'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Film,
  KeyRound,
  Loader2,
  Plus,
  Sparkles,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { KeyPickerSheet } from '@/components/ai/KeyPickerSheet';
import { ModelPickerSheet } from '@/components/ai/ModelPickerSheet';
import { PlanErrorCard, type PlanErrorCardData } from '@/components/new/PlanErrorCard';
import { ConfirmBottomSheet } from '@/components/settings/SettingsPrimitives';
import { useAiStore } from '@/lib/ai/useAiStore';
import { createRegistry, registerCoreModules } from '@/lib/engine';
import { lintPlan, planVideo, type VideoPlan } from '@/lib/engine/plan';
import { readVideoFromProject } from '@/lib/newProject/projectVideo';
import {
  composeDirectorSections,
  composePlanGuides,
  makePackSnapshot,
} from '@/lib/packs/compose';
import { CORE_KNOWN_MODULE_IDS, lintPack } from '@/lib/packs/lint';
import { digestProjectForTraining } from '@/lib/packs/train/digest';
import { scorePlanAgainstPack } from '@/lib/packs/train/scoreAgainstPack';
import { trainPack } from '@/lib/packs/train/trainPack';
import {
  TRAIN_LIMITS,
  TrainError,
  type PackDraft,
  type TrainReference,
  type TrainStage,
} from '@/lib/packs/train/types';
import { PackV1Schema, type PackV1 } from '@/lib/packs/types';
import { usePacksStore } from '@/lib/packs/usePacksStore';
import { createPlanLlmAdapter, mapLlmErrorToUiError } from '@/lib/planLlmAdapter';
import { useAppStore } from '@/store/useAppStore';
import { PackEditorForm } from './PackEditorForm';

type SheetStep = 'teach' | 'review' | 'test';

interface TrainPackSheetProps {
  open: boolean;
  onClose: () => void;
  onSaved?: (pack: PackV1) => void;
  prefillDigest?: string;
  prefillTitle?: string;
}

const STAGE_COPY: Record<TrainStage, string> = {
  studying: 'Studying your examples…',
  checking: 'Checking the draft…',
  repairing: 'Polishing the draft…',
  done: 'Draft ready',
};

function draftFromPack(pack: PackV1, prev: PackDraft): PackDraft {
  return {
    name: pack.name,
    summary: pack.summary,
    whenToUse: pack.whenToUse,
    defaults: pack.defaults,
    plan: pack.plan,
    director: pack.director,
    sampleIdea: prev.sampleIdea,
    learned: prev.learned,
  };
}

function isAbortError(err: unknown): boolean {
  return Boolean(
    err &&
      typeof err === 'object' &&
      (('name' in err && (err as { name?: string }).name === 'AbortError') ||
        ('code' in err && (err as { code?: string }).code === 'ABORT_ERR'))
  );
}

export function TrainPackSheet(props: TrainPackSheetProps) {
  if (!props.open) return null;
  return (
    <TrainPackSheetBody
      key={`${props.prefillTitle ?? ''}:${props.prefillDigest?.length ?? 0}`}
      onClose={props.onClose}
      onSaved={props.onSaved}
      prefillDigest={props.prefillDigest}
      prefillTitle={props.prefillTitle}
    />
  );
}

function TrainPackSheetBody({
  onClose,
  onSaved,
  prefillDigest,
  prefillTitle,
}: Omit<TrainPackSheetProps, 'open'>) {
  const aiHydrated = useAiStore((s) => s.hydrated);
  const hydrateAi = useAiStore((s) => s.hydrate);
  const keys = useAiStore((s) => s.keys);
  const activeKeyId = useAiStore((s) => s.activeKeyId);
  const modelByKey = useAiStore((s) => s.modelByKey);
  const favoriteModels = useAiStore((s) => s.favoriteModels);
  const modelCache = useAiStore((s) => s.modelCache);
  const setActiveKey = useAiStore((s) => s.setActiveKey);
  const setModel = useAiStore((s) => s.setModel);
  const toggleFavorite = useAiStore((s) => s.toggleFavorite);
  const refreshModels = useAiStore((s) => s.refreshModels);

  const packsHydrated = usePacksStore((s) => s.hydrated);
  const hydratePacks = usePacksStore((s) => s.hydrate);
  const existingPacks = usePacksStore((s) => s.packs);
  const savePack = usePacksStore((s) => s.save);
  const setLastUsedPack = usePacksStore((s) => s.setLastUsed);

  const projects = useAppStore((s) => s.projects);
  const addToast = useAppStore((s) => s.addToast);

  const registry = useMemo(() => {
    const r = createRegistry();
    registerCoreModules(r);
    return r;
  }, []);

  const [step, setStep] = useState<SheetStep>('teach');
  const [description, setDescription] = useState('');
  const [references, setReferences] = useState<TrainReference[]>([]);
  const [videoDigest, setVideoDigest] = useState<string | undefined>(prefillDigest);
  const [learningFromTitle, setLearningFromTitle] = useState<string | undefined>(prefillTitle);
  const [videoPickerOpen, setVideoPickerOpen] = useState(false);

  const [working, setWorking] = useState(false);
  const [stage, setStage] = useState<TrainStage>('studying');
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<PlanErrorCardData | null>(null);

  const [draft, setDraft] = useState<PackDraft | null>(null);
  const [pack, setPack] = useState<PackV1 | null>(null);
  const [editorNonce, setEditorNonce] = useState(0);
  const [isDirty, setIsDirty] = useState(false);
  const [showPromptPreview, setShowPromptPreview] = useState(false);
  const [refineNote, setRefineNote] = useState('');
  const [refinementsUsed, setRefinementsUsed] = useState(0);
  const [saveErrors, setSaveErrors] = useState<string[]>([]);
  const [discardConfirmOpen, setDiscardConfirmOpen] = useState(false);

  const [sampleIdea, setSampleIdea] = useState('');
  const [testing, setTesting] = useState(false);
  const [testError, setTestError] = useState<PlanErrorCardData | null>(null);
  const [testPlan, setTestPlan] = useState<VideoPlan | null>(null);

  const [keyPickerOpen, setKeyPickerOpen] = useState(false);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [modelRefreshing, setModelRefreshing] = useState(false);
  const [modelError, setModelError] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!aiHydrated) hydrateAi();
    if (!packsHydrated) hydratePacks();
  }, [aiHydrated, hydrateAi, packsHydrated, hydratePacks]);

  // Abort any in-flight request when the sheet unmounts.
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !working && !testing && !keyPickerOpen && !modelPickerOpen && !discardConfirmOpen) {
        if (isDirty || draft) {
          setDiscardConfirmOpen(true);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [working, testing, keyPickerOpen, modelPickerOpen, discardConfirmOpen, isDirty, draft, onClose]);

  const activeKey = useMemo(
    () => keys.find((k) => k.id === activeKeyId) ?? null,
    [keys, activeKeyId]
  );
  const activeModel = activeKeyId ? modelByKey[activeKeyId] ?? null : null;
  const activeModelsList = activeKeyId ? modelCache[activeKeyId]?.models ?? [] : [];
  const hasKey = keys.length > 0 && Boolean(activeKeyId);

  const learnableVideos = useMemo(() => {
    const out: Array<{ id: string; title: string; plan: VideoPlan; spec: NonNullable<ReturnType<typeof readVideoFromProject>>['spec'] }> = [];
    for (const proj of projects) {
      const stored = readVideoFromProject(proj);
      if (!stored) continue;
      out.push({
        id: proj.id,
        title: stored.plan.title || proj.title || 'Untitled video',
        plan: stored.plan,
        spec: stored.spec,
      });
    }
    return out;
  }, [projects]);

  const composed = useMemo(() => {
    if (!pack) return { planGuides: [], directorSections: [] };
    return {
      planGuides: composePlanGuides(pack),
      directorSections: composeDirectorSections(pack),
    };
  }, [pack]);

  const liveWarnings = useMemo(() => {
    if (!pack) return [];
    return lintPack(pack, CORE_KNOWN_MODULE_IDS).warnings;
  }, [pack]);

  const testScore = useMemo(() => {
    if (!testPlan || !pack) return null;
    return scorePlanAgainstPack(testPlan, pack);
  }, [testPlan, pack]);

  const testLintWarnings = useMemo(() => {
    if (!testPlan) return [];
    return lintPlan(testPlan);
  }, [testPlan]);

  const mapTrainError = useCallback(
    (err: unknown): PlanErrorCardData => {
      if (err instanceof TrainError) {
        if (err.kind === 'too_similar') {
          return {
            message: 'The result was too close to your reference text — try again or shorten the reference.',
            action: 'retry',
            details: err.field ? `Field: ${err.field}` : undefined,
          };
        }
        if (err.kind === 'truncated') {
          return {
            message: err.message,
            action: 'model_picker',
          };
        }
        return {
          message: err.message,
          action: 'retry',
        };
      }
      return mapLlmErrorToUiError(err, { keyId: activeKeyId, currentModel: activeModel });
    },
    [activeKeyId, activeModel]
  );

  const handleRefreshModels = useCallback(async () => {
    if (!activeKeyId) return;
    setModelRefreshing(true);
    setModelError(null);
    try {
      await refreshModels(activeKeyId);
    } catch (err) {
      setModelError(err instanceof Error ? err.message : 'Could not load models.');
    } finally {
      setModelRefreshing(false);
    }
  }, [activeKeyId, refreshModels]);

  const handleRunTrain = useCallback(
    async (mode: 'create' | 'refine') => {
      if (working) return;
      if (mode === 'refine' && (!draft || !pack || !refineNote.trim())) return;
      if (mode === 'refine' && refinementsUsed >= TRAIN_LIMITS.maxRefinements) return;

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setWorking(true);
      setStage('studying');
      setNotice(null);
      setError(null);
      setSaveErrors([]);
      setStep('review');

      try {
        const adapter = await createPlanLlmAdapter({
          purpose: 'plan',
          onNotice: setNotice,
        });

        const existingIds = existingPacks.map((item) => item.pack.id);
        const previousDraft =
          mode === 'refine' && draft && pack ? draftFromPack(pack, draft) : undefined;

        const res = await trainPack(
          {
            description: description.trim(),
            references: references
              .map((r) => ({ label: r.label.trim(), notes: r.notes.trim() }))
              .filter((r) => r.notes.length > 0),
            ...(videoDigest ? { videoDigest } : {}),
            ...(previousDraft ? { previous: previousDraft } : {}),
            ...(mode === 'refine' ? { feedback: refineNote.trim() } : {}),
          },
          {
            llm: adapter.llm,
            registry,
            signal: controller.signal,
            onStage: setStage,
          },
          existingIds
        );

        setDraft(res.draft);
        setPack(res.pack);
        setEditorNonce((n) => n + 1);
        setSampleIdea((prev) => (mode === 'refine' && prev.trim() ? prev : res.draft.sampleIdea));
        setIsDirty(false);
        setTestPlan(null);
        setTestError(null);
        if (mode === 'refine') {
          setRefinementsUsed((c) => c + 1);
          setRefineNote('');
        }
      } catch (err) {
        if (isAbortError(err)) {
          if (mode === 'create' && !draft) {
            setStep('teach');
          }
          return;
        }
        setError(mapTrainError(err));
        if (mode === 'create' && !draft) {
          setStep('teach');
        }
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null;
        }
        setWorking(false);
        setNotice(null);
      }
    },
    [
      working,
      draft,
      pack,
      refineNote,
      refinementsUsed,
      existingPacks,
      description,
      references,
      videoDigest,
      registry,
      mapTrainError,
    ]
  );

  const handleRunTest = useCallback(async () => {
    if (!pack || testing) return;
    if (sampleIdea.trim().length < 12) {
      setTestError({
        message: 'Write a sample idea (at least 12 characters) to test this video type.',
        action: 'retry',
      });
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setTesting(true);
    setTestError(null);
    setNotice(null);

    try {
      const schemaCheck = PackV1Schema.safeParse(pack);
      if (!schemaCheck.success) {
        setTestError({
          message: schemaCheck.error.issues[0]?.message ?? 'Fix the draft fields before testing.',
          action: 'retry',
        });
        return;
      }

      const snapshot = makePackSnapshot(schemaCheck.data);
      const adapter = await createPlanLlmAdapter({
        purpose: 'plan',
        onNotice: setNotice,
      });

      const res = await planVideo(
        {
          idea: sampleIdea.trim(),
          durationPref: 'auto',
          packGuides: snapshot.planGuides,
        },
        { llm: adapter.llm, signal: controller.signal }
      );
      setTestPlan(res.plan);
    } catch (err) {
      if (isAbortError(err)) return;
      setTestError(mapLlmErrorToUiError(err, { keyId: activeKeyId, currentModel: activeModel }));
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
      setTesting(false);
      setNotice(null);
    }
  }, [pack, testing, sampleIdea, activeKeyId, activeModel]);

  const handleSave = useCallback(() => {
    if (!pack) return;
    const normalized: PackV1 = { ...pack, rev: 1 };
    const schemaRes = PackV1Schema.safeParse(normalized);
    const schemaErrors = schemaRes.success
      ? []
      : schemaRes.error.issues.map((i) =>
          i.path.length > 0 ? `${i.path.join('.')}: ${i.message}` : i.message
        );
    const lintRes = schemaRes.success
      ? lintPack(schemaRes.data, CORE_KNOWN_MODULE_IDS)
      : { errors: [], warnings: [] };
    const combined = Array.from(new Set([...schemaErrors, ...lintRes.errors]));
    if (combined.length > 0) {
      setSaveErrors(combined);
      setStep('review');
      return;
    }

    const res = savePack(schemaRes.data!, 'trained');
    if (!res.ok) {
      setSaveErrors(res.errors && res.errors.length > 0 ? res.errors : [res.error]);
      setStep('review');
      return;
    }

    setLastUsedPack(res.stored.pack.id);
    addToast({ type: 'success', title: 'Video type saved' });
    onSaved?.(res.stored.pack);
    onClose();
  }, [pack, savePack, setLastUsedPack, addToast, onSaved, onClose]);

  const handleRequestClose = () => {
    if (working || testing) {
      abortRef.current?.abort();
      return;
    }
    if (draft || isDirty) {
      setDiscardConfirmOpen(true);
    } else {
      onClose();
    }
  };

  const canCreate =
    description.trim().length >= TRAIN_LIMITS.descriptionMin && hasKey && !working;
  const refinementsLeft = Math.max(0, TRAIN_LIMITS.maxRefinements - refinementsUsed);

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-[var(--jx-bg)] text-[var(--jx-text)]"
      role="dialog"
      aria-modal="true"
      aria-label="Train a new video type"
    >
      {/* Header */}
      <header
        className="shrink-0 bg-[var(--jx-surface)] border-b border-[var(--jx-border)] px-4 pb-3"
        style={{ paddingTop: 'max(14px, env(safe-area-inset-top))' }}
      >
        <div className="max-w-lg mx-auto flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-base font-display font-bold truncate">Train a video type</h1>
            <div className="flex items-center gap-2 mt-1 text-[11px] font-semibold">
              {(['teach', 'review', 'test'] as const).map((s, idx) => {
                const active = step === s;
                const enabled = s === 'teach' || Boolean(pack);
                return (
                  <button
                    key={s}
                    type="button"
                    disabled={!enabled || working || testing}
                    onClick={() => setStep(s)}
                    className={`px-2 py-0.5 rounded-md capitalize transition-colors disabled:opacity-45 ${
                      active
                        ? 'bg-[var(--jx-accent)]/15 text-[var(--jx-accent)]'
                        : 'text-[var(--jx-text-3)]'
                    }`}
                  >
                    {idx + 1}. {s}
                  </button>
                );
              })}
            </div>
          </div>
          <button
            type="button"
            onClick={handleRequestClose}
            aria-label="Close"
            className="min-w-[44px] min-h-[44px] -mr-2 rounded-xl flex items-center justify-center text-[var(--jx-text-2)] hover:text-[var(--jx-text)]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </header>

      {/* Scrollable Body */}
      <main
        className="flex-1 overflow-y-auto overscroll-contain px-4 py-5"
        style={{ paddingBottom: 'max(28px, env(safe-area-inset-bottom))' }}
      >
        <div className="max-w-lg mx-auto space-y-4">
          {/* STEP 1: TEACH */}
          {step === 'teach' && (
            <>
              {!hasKey && (
                <div className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-accent)]/40 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0">
                    <div className="w-9 h-9 rounded-xl bg-[var(--jx-accent)]/15 flex items-center justify-center shrink-0">
                      <KeyRound className="w-4 h-4 text-[var(--jx-accent)]" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-[var(--jx-text)]">
                        Add your AI key to continue
                      </p>
                      <p className="text-xs text-[var(--jx-text-2)] leading-[1.45]">
                        You can describe your style now, then add an encrypted key in Settings.
                      </p>
                    </div>
                  </div>
                  <Link
                    href="/settings"
                    className="min-h-[44px] px-4 rounded-xl jexra-gradient text-xs font-semibold inline-flex items-center justify-center shrink-0"
                  >
                    Open Settings
                  </Link>
                </div>
              )}

              {learningFromTitle && videoDigest && (
                <div className="rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-accent)]/40 px-3.5 py-2.5 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0 text-xs">
                    <Film className="w-4 h-4 text-[var(--jx-accent)] shrink-0" />
                    <span className="truncate">
                      Learning from:{' '}
                      <strong className="font-semibold text-[var(--jx-text)]">
                        {learningFromTitle}
                      </strong>
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setVideoDigest(undefined);
                      setLearningFromTitle(undefined);
                    }}
                    aria-label="Clear selected video"
                    className="text-[var(--jx-text-3)] hover:text-[var(--jx-text)] p-1 shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              )}

              {error && (
                <PlanErrorCard
                  error={error}
                  onRetry={() => void handleRunTrain('create')}
                  onOpenModelPicker={() => {
                    setModelError(null);
                    setModelPickerOpen(true);
                  }}
                  onSwitchModel={(modelId) => {
                    if (activeKeyId) setModel(activeKeyId, modelId);
                    setError(null);
                  }}
                  onDismiss={() => setError(null)}
                />
              )}

              <div className="rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-4">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="train-desc"
                      className="text-sm font-semibold text-[var(--jx-text)]"
                    >
                      What kind of video is this?
                    </label>
                    <span className="text-[11px] font-mono tabular-nums text-[var(--jx-text-3)]">
                      {description.length}/{TRAIN_LIMITS.descriptionMax}
                    </span>
                  </div>
                  <p className="text-xs text-[var(--jx-text-2)]">
                    Who is it for, what makes it good?
                  </p>
                  <textarea
                    id="train-desc"
                    rows={5}
                    maxLength={TRAIN_LIMITS.descriptionMax}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="e.g. Fast-paced 30-second product teardowns for busy shoppers. Opens with a bold visual hook, breaks down 3 clever features, and ends with a clean payoff."
                    className="w-full rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3.5 py-2.5 text-sm text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] leading-[1.55] resize-none focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                  />
                  {description.trim().length > 0 &&
                    description.trim().length < TRAIN_LIMITS.descriptionMin && (
                      <p className="text-xs text-[var(--jx-text-3)]">
                        Write at least {TRAIN_LIMITS.descriptionMin} characters.
                      </p>
                    )}
                </div>

                {/* Optional Reference notes */}
                <div className="space-y-2.5 pt-2 border-t border-[var(--jx-border)]">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-semibold text-[var(--jx-text)]">
                      Reference notes (optional, {references.length}/{TRAIN_LIMITS.maxReferences})
                    </p>
                    {references.length < TRAIN_LIMITS.maxReferences && (
                      <button
                        type="button"
                        onClick={() =>
                          setReferences((prev) => [...prev, { label: '', notes: '' }])
                        }
                        className="min-h-[36px] px-2.5 rounded-lg bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-medium inline-flex items-center gap-1"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Add note</span>
                      </button>
                    )}
                  </div>
                  <p className="text-[11px] text-[var(--jx-text-3)] leading-relaxed">
                    Paste a script or describe what happens and how it looks. The AI learns the
                    style, it does not copy.
                  </p>

                  {references.map((ref, idx) => (
                    <div
                      key={idx}
                      className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3 space-y-2"
                    >
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          maxLength={TRAIN_LIMITS.refLabelMax}
                          value={ref.label}
                          onChange={(e) => {
                            const next = references.slice();
                            next[idx] = { ...next[idx], label: e.target.value };
                            setReferences(next);
                          }}
                          placeholder={`Reference ${idx + 1} label`}
                          className="flex-1 min-h-[38px] rounded-lg bg-[var(--jx-surface)] border border-[var(--jx-border)] px-3 text-xs text-[var(--jx-text)]"
                        />
                        <button
                          type="button"
                          aria-label={`Remove reference ${idx + 1}`}
                          onClick={() =>
                            setReferences((prev) => prev.filter((_, i) => i !== idx))
                          }
                          className="min-w-[38px] min-h-[38px] rounded-lg bg-[var(--jx-surface)] border border-[var(--jx-border)] flex items-center justify-center text-[var(--jx-text-3)] hover:text-rose-400"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <textarea
                        rows={3}
                        maxLength={TRAIN_LIMITS.refNotesMax}
                        value={ref.notes}
                        onChange={(e) => {
                          const next = references.slice();
                          next[idx] = { ...next[idx], notes: e.target.value };
                          setReferences(next);
                        }}
                        placeholder="Describe the pacing, hook, camera moves, or paste a short script excerpt."
                        className="w-full rounded-lg bg-[var(--jx-surface)] border border-[var(--jx-border)] px-3 py-2 text-xs text-[var(--jx-text)] resize-none"
                      />
                      <p className="text-right text-[10px] font-mono text-[var(--jx-text-3)]">
                        {ref.notes.length}/{TRAIN_LIMITS.refNotesMax}
                      </p>
                    </div>
                  ))}
                </div>

                {/* Learn from finished project */}
                {learnableVideos.length > 0 && (
                  <div className="space-y-2 pt-2 border-t border-[var(--jx-border)]">
                    <button
                      type="button"
                      onClick={() => setVideoPickerOpen((v) => !v)}
                      aria-expanded={videoPickerOpen}
                      className="w-full min-h-[42px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] flex items-center justify-between gap-2"
                    >
                      <span className="inline-flex items-center gap-2">
                        <Film className="w-4 h-4 text-[var(--jx-accent)]" />
                        <span>Learn from one of my videos</span>
                      </span>
                      {videoPickerOpen ? (
                        <ChevronUp className="w-4 h-4 text-[var(--jx-text-3)]" />
                      ) : (
                        <ChevronDown className="w-4 h-4 text-[var(--jx-text-3)]" />
                      )}
                    </button>
                    {videoPickerOpen && (
                      <div className="space-y-1.5 max-h-48 overflow-y-auto">
                        {learnableVideos.map((v) => (
                          <button
                            key={v.id}
                            type="button"
                            onClick={() => {
                              setVideoDigest(digestProjectForTraining(v.plan, v.spec));
                              setLearningFromTitle(v.title);
                              setVideoPickerOpen(false);
                            }}
                            className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-left text-xs font-medium text-[var(--jx-text)] hover:border-[var(--jx-accent)] truncate"
                          >
                            {v.title}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* Active Key / Model chips */}
                {hasKey && (
                  <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[var(--jx-border)]">
                    <button
                      type="button"
                      onClick={() => setKeyPickerOpen(true)}
                      className="min-h-[40px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text)] inline-flex items-center gap-1.5 max-w-full"
                    >
                      <KeyRound className="w-3.5 h-3.5 text-[var(--jx-accent)] shrink-0" />
                      <span className="truncate">{activeKey?.label || 'Select key'}</span>
                      <ChevronDown className="w-3.5 h-3.5 text-[var(--jx-text-3)] shrink-0" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setModelError(null);
                        setModelPickerOpen(true);
                      }}
                      className="min-h-[40px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-mono text-[var(--jx-text-2)] inline-flex items-center gap-1.5 max-w-full min-w-0"
                    >
                      <span className="truncate">{activeModel || 'Choose model'}</span>
                      <ChevronDown className="w-3.5 h-3.5 text-[var(--jx-text-3)] shrink-0" />
                    </button>
                  </div>
                )}
              </div>

              <div className="space-y-2">
                <button
                  type="button"
                  disabled={!canCreate}
                  onClick={() => void handleRunTrain('create')}
                  className="w-full min-h-[48px] px-4 rounded-2xl jexra-gradient text-sm font-bold inline-flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  <Sparkles className="w-4 h-4" />
                  <span>Create video type draft</span>
                </button>
                <p className="text-center text-[11px] text-[var(--jx-text-3)]">
                  Uses 1–2 AI calls with your key
                </p>
              </div>
            </>
          )}

          {/* STEP 2: REVIEW */}
          {step === 'review' && (
            <>
              {working && (
                <div className="rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-5 space-y-3">
                  <div className="flex items-center gap-3">
                    <Loader2 className="w-5 h-5 text-[var(--jx-accent)] animate-spin shrink-0" />
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-[var(--jx-text)]">
                        {STAGE_COPY[stage]}
                      </p>
                      <p className="text-xs text-[var(--jx-text-2)]">
                        {notice || 'Distilling structure, pacing, and visual rules.'}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => abortRef.current?.abort()}
                    className="min-h-[40px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)]"
                  >
                    Cancel
                  </button>
                </div>
              )}

              {!working && error && (
                <PlanErrorCard
                  error={error}
                  onRetry={() => void handleRunTrain(draft ? 'refine' : 'create')}
                  onOpenModelPicker={() => {
                    setModelError(null);
                    setModelPickerOpen(true);
                  }}
                  onSwitchModel={(modelId) => {
                    if (activeKeyId) setModel(activeKeyId, modelId);
                    setError(null);
                  }}
                  onDismiss={() => setError(null)}
                />
              )}

              {!working && pack && draft && (
                <>
                  {draft.learned.length > 0 && (
                    <section className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-2">
                      <h2 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--jx-text-3)]">
                        AI learned
                      </h2>
                      <ul className="list-disc pl-4 space-y-1 text-xs text-[var(--jx-text-2)] leading-relaxed">
                        {draft.learned.map((item, idx) => (
                          <li key={idx}>{item}</li>
                        ))}
                      </ul>
                    </section>
                  )}

                  {saveErrors.length > 0 && (
                    <div
                      role="alert"
                      className="rounded-xl bg-rose-500/10 border border-rose-500/25 p-3 space-y-1 text-xs text-rose-500 dark:text-rose-400"
                    >
                      <p className="font-semibold">Fix these before saving:</p>
                      <ul className="list-disc pl-4 space-y-0.5">
                        {saveErrors.map((errMsg) => (
                          <li key={errMsg}>{errMsg}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {liveWarnings.length > 0 && (
                    <div className="rounded-xl bg-amber-500/10 border border-amber-500/25 p-3 space-y-1 text-xs text-amber-700 dark:text-amber-300">
                      <p className="font-semibold inline-flex items-center gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                        <span>Draft warnings</span>
                      </p>
                      <ul className="list-disc pl-4 space-y-0.5 text-[var(--jx-text-2)]">
                        {liveWarnings.map((w) => (
                          <li key={w}>{w}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  <section className="rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4">
                    <PackEditorForm
                      key={editorNonce}
                      initialPack={pack}
                      hideFooter
                      onCancel={() => setDiscardConfirmOpen(true)}
                      onSave={(updated) => {
                        setPack(updated);
                        return { ok: true };
                      }}
                      onDraftChange={(updated, dirty) => {
                        setPack(updated);
                        setIsDirty(dirty);
                      }}
                    />
                  </section>

                  {/* Collapsible AI preview */}
                  <section className="rounded-xl border border-[var(--jx-border)] bg-[var(--jx-surface)] overflow-hidden">
                    <button
                      type="button"
                      onClick={() => setShowPromptPreview((v) => !v)}
                      aria-expanded={showPromptPreview}
                      className="w-full min-h-[44px] px-4 py-2.5 flex items-center justify-between gap-2 text-xs font-semibold text-[var(--jx-text)]"
                    >
                      <span>Show what the AI sees</span>
                      {showPromptPreview ? (
                        <ChevronUp className="w-4 h-4 text-[var(--jx-text-3)]" />
                      ) : (
                        <ChevronDown className="w-4 h-4 text-[var(--jx-text-3)]" />
                      )}
                    </button>
                    {showPromptPreview && (
                      <div className="px-4 pb-4 pt-2 border-t border-[var(--jx-border)] space-y-3 text-[11px] font-mono text-[var(--jx-text-2)] whitespace-pre-wrap break-words">
                        <div className="space-y-1.5">
                          <p className="text-[10px] font-sans font-semibold uppercase tracking-wider text-[var(--jx-text-3)]">
                            Planner guides ({composed.planGuides.length})
                          </p>
                          {composed.planGuides.map((g, idx) => (
                            <div
                              key={idx}
                              className="rounded-lg bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-2.5"
                            >
                              {g}
                            </div>
                          ))}
                        </div>
                        <div className="space-y-1.5">
                          <p className="text-[10px] font-sans font-semibold uppercase tracking-wider text-[var(--jx-text-3)]">
                            Director sections ({composed.directorSections.length})
                          </p>
                          {composed.directorSections.map((s, idx) => (
                            <div
                              key={idx}
                              className="rounded-lg bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-2.5"
                            >
                              {s}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </section>

                  {/* Improve with a note */}
                  <section className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <label
                        htmlFor="train-refine-note"
                        className="text-xs font-semibold text-[var(--jx-text)]"
                      >
                        Improve with a note
                      </label>
                      <span className="text-[11px] text-[var(--jx-text-3)]">
                        {refinementsLeft} of {TRAIN_LIMITS.maxRefinements} left
                      </span>
                    </div>
                    <textarea
                      id="train-refine-note"
                      rows={2}
                      maxLength={TRAIN_LIMITS.feedbackMax}
                      value={refineNote}
                      disabled={refinementsLeft === 0}
                      onChange={(e) => setRefineNote(e.target.value)}
                      placeholder="e.g. Make pacing faster and give the opening hook more energy"
                      className="w-full rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 py-2 text-xs text-[var(--jx-text)] resize-none disabled:opacity-50"
                    />
                    <button
                      type="button"
                      disabled={refinementsLeft === 0 || !refineNote.trim() || !hasKey}
                      onClick={() => void handleRunTrain('refine')}
                      className="min-h-[40px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] disabled:opacity-50"
                    >
                      Improve draft (1–2 calls)
                    </button>
                  </section>

                  <div className="grid grid-cols-3 gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setDiscardConfirmOpen(true)}
                      className="min-h-[46px] px-3 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text-2)]"
                    >
                      Discard
                    </button>
                    <button
                      type="button"
                      onClick={() => setStep('test')}
                      className="min-h-[46px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)]"
                    >
                      Test it
                    </button>
                    <button
                      type="button"
                      onClick={handleSave}
                      className="min-h-[46px] px-3 rounded-xl jexra-gradient text-xs font-bold"
                    >
                      Save
                    </button>
                  </div>
                </>
              )}
            </>
          )}

          {/* STEP 3: TEST */}
          {step === 'test' && pack && (
            <>
              <div className="rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-3">
                <div className="space-y-1">
                  <label
                    htmlFor="train-sample-idea"
                    className="text-sm font-semibold text-[var(--jx-text)]"
                  >
                    Sample idea to test
                  </label>
                  <p className="text-xs text-[var(--jx-text-2)]">
                    Runs 1 AI planning call using this draft. Testing never saves a project.
                  </p>
                </div>
                <textarea
                  id="train-sample-idea"
                  rows={3}
                  maxLength={2000}
                  value={sampleIdea}
                  onChange={(e) => setSampleIdea(e.target.value)}
                  className="w-full rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 py-2 text-sm text-[var(--jx-text)] resize-none"
                />
                <button
                  type="button"
                  disabled={testing || !hasKey || sampleIdea.trim().length < 12}
                  onClick={() => void handleRunTest()}
                  className="w-full min-h-[46px] px-4 rounded-xl jexra-gradient text-sm font-bold inline-flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  {testing ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>{notice || 'Running test plan…'}</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-4 h-4" />
                      <span>{testPlan ? 'Run again' : 'Run test'}</span>
                    </>
                  )}
                </button>
              </div>

              {testError && (
                <PlanErrorCard
                  error={testError}
                  onRetry={() => void handleRunTest()}
                  onOpenModelPicker={() => {
                    setModelError(null);
                    setModelPickerOpen(true);
                  }}
                  onSwitchModel={(modelId) => {
                    if (activeKeyId) setModel(activeKeyId, modelId);
                    setTestError(null);
                  }}
                  onDismiss={() => setTestError(null)}
                />
              )}

              {testPlan && testScore && (
                <div className="space-y-3">
                  <section className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-2.5">
                    <h2 className="text-sm font-semibold text-[var(--jx-text)]">
                      {testPlan.title}
                    </h2>
                    <ul className="space-y-1.5">
                      {testPlan.beats.map((b, idx) => (
                        <li
                          key={b.id}
                          className="flex items-center gap-2.5 text-xs text-[var(--jx-text-2)]"
                        >
                          <span className="w-10 font-mono text-[var(--jx-text-3)] shrink-0">
                            {b.seconds}s
                          </span>
                          <span className="truncate">
                            {idx + 1}. {b.title}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </section>

                  <section className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-2.5">
                    <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--jx-text-3)]">
                      Pack checks
                    </h3>
                    <ul className="space-y-2">
                      {testScore.checks.map((c) => (
                        <li key={c.label} className="flex items-start gap-2.5 text-xs">
                          {c.ok ? (
                            <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                          ) : (
                            <XCircle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
                          )}
                          <div className="min-w-0">
                            <p className="font-semibold text-[var(--jx-text)]">{c.label}</p>
                            <p className="text-[var(--jx-text-2)] leading-snug">{c.detail}</p>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </section>

                  {testLintWarnings.length > 0 && (
                    <section className="rounded-xl bg-amber-500/10 border border-amber-500/25 p-3 space-y-1 text-xs text-amber-700 dark:text-amber-300">
                      <p className="font-semibold">Plan notes</p>
                      <ul className="list-disc pl-4 space-y-0.5 text-[var(--jx-text-2)]">
                        {testLintWarnings.map((w, i) => (
                          <li key={`${w.code}-${i}`}>{w.message}</li>
                        ))}
                      </ul>
                    </section>
                  )}
                </div>
              )}

              <div className="grid grid-cols-2 gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => setStep('review')}
                  className="min-h-[46px] px-4 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)]"
                >
                  Back to edit
                </button>
                <button
                  type="button"
                  onClick={handleSave}
                  className="min-h-[46px] px-4 rounded-xl jexra-gradient text-xs font-bold"
                >
                  Save
                </button>
              </div>
            </>
          )}
        </div>
      </main>

      <ConfirmBottomSheet
        open={discardConfirmOpen}
        title="Discard this draft?"
        description="Your unsaved video type draft will be lost."
        confirmLabel="Discard"
        destructive
        onCancel={() => setDiscardConfirmOpen(false)}
        onConfirm={() => {
          setDiscardConfirmOpen(false);
          onClose();
        }}
      />

      <KeyPickerSheet
        open={keyPickerOpen}
        keys={keys}
        activeKeyId={activeKeyId}
        modelByKey={modelByKey}
        onSelect={(id) => setActiveKey(id)}
        onManageKeys={() => {
          onClose();
        }}
        onClose={() => setKeyPickerOpen(false)}
      />

      <ModelPickerSheet
        open={modelPickerOpen}
        models={activeModelsList}
        selectedModelId={activeModel}
        favoriteIds={favoriteModels}
        refreshing={modelRefreshing}
        error={modelError}
        onSelect={(modelId) => {
          if (activeKeyId) setModel(activeKeyId, modelId);
        }}
        onToggleFavorite={(modelId) => toggleFavorite(modelId)}
        onRefresh={() => void handleRefreshModels()}
        onClose={() => setModelPickerOpen(false)}
      />
    </div>
  );
}
