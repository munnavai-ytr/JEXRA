'use client';

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  Camera,
  Captions,
  Check,
  Info,
  Moon,
  ScanSearch,
  Send,
  Sparkles,
  Trash2,
  Undo2,
  Wand2,
  X,
} from 'lucide-react';
import {
  EDIT_LIMITS,
  formatSelectionLabel,
  type ChatAiProposalItem,
  type ChatItem,
  type EditSuggestionChip,
  type RegionSelection,
} from '@/lib/edit';
import type { ChangeSheetState } from '@/components/new/ChangeSheet';
import { ChangeSteps } from '@/components/new/ChangeSteps';
import { PlanErrorCard } from '@/components/new/PlanErrorCard';
import { AiEditProgress } from './AiEditProgress';

const FIXED_STARTER_CHIPS: readonly EditSuggestionChip[] = [
  { id: 'starter-night', label: 'Make scene 3 night', prompt: 'Make scene 3 night' },
  { id: 'starter-camera', label: 'Camera closer', prompt: 'Camera closer' },
  {
    id: 'starter-captions',
    label: 'Make captions yellow and bigger',
    prompt: 'Make captions yellow and bigger',
  },
];

const UNSUPPORTED_HELPER_LINE =
  'I can help with scene look, camera, lighting, captions and voice timing/volume.';

function renderSuggestionIcon(chipId: string) {
  if (chipId === 'starter-night') {
    return <Moon className="w-3.5 h-3.5 text-[var(--jx-accent)] shrink-0" />;
  }
  if (chipId === 'starter-camera') {
    return <Camera className="w-3.5 h-3.5 text-[var(--jx-accent)] shrink-0" />;
  }
  if (chipId === 'starter-captions') {
    return <Captions className="w-3.5 h-3.5 text-[var(--jx-accent)] shrink-0" />;
  }
  return <Wand2 className="w-3.5 h-3.5 text-[var(--jx-accent)] shrink-0" />;
}

interface AiEditPanelProps {
  open: boolean;
  items: readonly ChatItem[];
  activeState: ChangeSheetState | null;
  draft: string;
  suggestionChips: readonly EditSuggestionChip[];
  busy: boolean;
  disabledEditReason?: string;
  undoCount: number;
  isAdmin: boolean;
  autoFocusNonce?: number;
  selection?: RegionSelection | null;
  onClearSelection?: () => void;
  onSelectAgain?: () => void;
  onDraftChange: (val: string) => void;
  onSubmitPrompt: (text: string) => void;
  onClarifyAnswer: (answer: string) => void;
  onApplyProposal: () => void;
  onCancelActive: () => void;
  onCancelProposal: () => void;
  onDismissBlockedOrError: () => void;
  onRetry: () => void;
  onOpenModelPicker: () => void;
  onSwitchModel?: (modelId: string) => void;
  onUndo: () => void;
  onClearChat: () => void;
  onClose: () => void;
}

export function AiEditPanel({
  open,
  items,
  activeState,
  draft,
  suggestionChips,
  busy,
  disabledEditReason,
  undoCount,
  isAdmin,
  autoFocusNonce,
  selection = null,
  onClearSelection,
  onSelectAgain,
  onDraftChange,
  onSubmitPrompt,
  onClarifyAnswer,
  onApplyProposal,
  onCancelActive,
  onCancelProposal,
  onDismissBlockedOrError,
  onRetry,
  onOpenModelPicker,
  onSwitchModel,
  onUndo,
  onClearChat,
  onClose,
}: AiEditPanelProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const localTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const nearBottomRef = useRef<boolean>(true);
  const dragStartRef = useRef<{ y: number; t: number } | null>(null);
  const applyingStartedAtRef = useRef<number | null>(null);

  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [clarifyFreeText, setClarifyFreeText] = useState('');
  const [expandedForNonce, setExpandedForNonce] = useState<number | null>(null);
  const [dragY, setDragY] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [applyingStartedAt, setApplyingStartedAt] = useState<number | null>(null);
  const [vp, setVp] = useState<{
    isDesktop: boolean;
    keyboardOffset: number;
    vvHeight: number | null;
  }>({
    isDesktop: false,
    keyboardOffset: 0,
    vvHeight: null,
  });

  // Track applying start time while mounted so elapsed timer survives close/reopen
  const applyingActive = activeState?.phase === 'applying';
  useEffect(() => {
    if (applyingActive) {
      if (applyingStartedAtRef.current === null) {
        const started = Date.now();
        applyingStartedAtRef.current = started;
        Promise.resolve().then(() => {
          if (applyingStartedAtRef.current === started) {
            setApplyingStartedAt(started);
          }
        });
      }
      return;
    }
    if (applyingStartedAtRef.current !== null) {
      applyingStartedAtRef.current = null;
      Promise.resolve().then(() => {
        if (applyingStartedAtRef.current === null) {
          setApplyingStartedAt(null);
        }
      });
    }
  }, [applyingActive]);

  // Merge fixed starter chips with up to 2 dynamic chips (excluding Redo scene / Regenerate all)
  const displayChips = useMemo(() => {
    const fixedPrompts = new Set(FIXED_STARTER_CHIPS.map((c) => c.prompt.toLowerCase()));
    const dynamic = suggestionChips
      .filter((chip) => {
        const lbl = chip.label.trim();
        const prm = chip.prompt.trim();
        if (/^(?:redo\s+scene|regenerate\s+all)/i.test(lbl)) return false;
        if (/^(?:redo\s+scene|regenerate\s+all)/i.test(prm)) return false;
        if (fixedPrompts.has(prm.toLowerCase())) return false;
        return true;
      })
      .slice(0, 2);
    return [...FIXED_STARTER_CHIPS, ...dynamic];
  }, [suggestionChips]);

  // Responsive breakpoint + visualViewport keyboard tracking (no page layout shift)
  useEffect(() => {
    if (!open || typeof window === 'undefined') return;
    const mq = window.matchMedia('(min-width: 768px)');
    const measure = () => {
      const isDesktop = mq.matches;
      const visual = window.visualViewport;
      if (isDesktop || !visual) {
        setVp({ isDesktop, keyboardOffset: 0, vvHeight: null });
        return;
      }
      const kb = Math.max(0, Math.round(window.innerHeight - (visual.height + visual.offsetTop)));
      setVp({
        isDesktop: false,
        keyboardOffset: kb,
        vvHeight: Math.round(visual.height),
      });
    };

    measure();
    mq.addEventListener?.('change', measure);
    window.visualViewport?.addEventListener('resize', measure);
    window.visualViewport?.addEventListener('scroll', measure);
    window.addEventListener('resize', measure);

    return () => {
      mq.removeEventListener?.('change', measure);
      window.visualViewport?.removeEventListener('resize', measure);
      window.visualViewport?.removeEventListener('scroll', measure);
      window.removeEventListener('resize', measure);
    };
  }, [open]);

  // Escape closes drawer (desktop convenience)
  useEffect(() => {
    if (!open) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  // Auto-size textarea 1-4 lines
  useEffect(() => {
    const el = localTextareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const nextH = Math.min(104, Math.max(40, el.scrollHeight));
    el.style.height = `${nextH}px`;
  }, [draft, open]);

  // Focus textarea when explicitly requested (e.g. "Edit my request")
  const lastFocusNonceRef = useRef<number | undefined>(autoFocusNonce);
  useEffect(() => {
    if (autoFocusNonce === undefined || autoFocusNonce === 0) return;
    if (lastFocusNonceRef.current === autoFocusNonce) return;
    lastFocusNonceRef.current = autoFocusNonce;
    if (!open) return;
    const raf = window.requestAnimationFrame(() => {
      localTextareaRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [autoFocusNonce, open]);

  // Smart auto-scroll: stick to bottom only when near bottom
  useEffect(() => {
    if (!open) return;
    const el = scrollRef.current;
    if (!el || !nearBottomRef.current) return;
    el.scrollTop = el.scrollHeight;
  }, [open, items.length, activeState?.phase, confirmClearOpen]);

  // Reset transient clarify input whenever leaving clarify phase
  useEffect(() => {
    if (activeState?.phase === 'clarify') return;
    Promise.resolve().then(() => setClarifyFreeText(''));
  }, [activeState?.phase]);

  if (!open) return null;

  // Identify latest proposal & latest pending proposal
  let livePendingProposalId: string | null = null;
  let latestProposalStatus: ChatAiProposalItem['status'] | null = null;
  for (let i = items.length - 1; i >= 0; i -= 1) {
    const entry = items[i];
    if (entry.role === 'ai' && entry.kind === 'proposal') {
      if (latestProposalStatus === null) {
        latestProposalStatus = entry.status;
      }
      if (livePendingProposalId === null && entry.status === 'pending') {
        livePendingProposalId = entry.id;
      }
    }
    if (latestProposalStatus !== null && livePendingProposalId !== null) {
      break;
    }
  }

  const headerStatus: 'Working' | 'Done' | 'Ready' =
    activeState?.phase === 'routing' || activeState?.phase === 'applying'
      ? 'Working'
      : !activeState && latestProposalStatus === 'applied'
        ? 'Done'
        : 'Ready';

  const statusPillClass =
    headerStatus === 'Working'
      ? 'bg-[var(--jx-accent)]/15 border border-[var(--jx-accent)]/30 text-[var(--jx-accent)]'
      : headerStatus === 'Done'
        ? 'bg-emerald-500/15 border border-emerald-500/30 text-emerald-400'
        : 'bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[var(--jx-text-3)]';

  const inputLocked =
    busy ||
    Boolean(disabledEditReason) ||
    activeState?.phase === 'routing' ||
    activeState?.phase === 'applying';
  const focusKey = autoFocusNonce ?? -1;
  const isCompact =
    Boolean(selection) && !activeState && !busy && expandedForNonce !== focusKey;
  const canSend = !inputLocked && draft.trim().length > 0;

  const submitDraft = () => {
    if (!canSend) return;
    const clean = draft.trim().slice(0, EDIT_LIMITS.maxRequestChars);
    if (!clean) return;
    nearBottomRef.current = true;
    setExpandedForNonce(focusKey);
    onDraftChange('');
    onSubmitPrompt(clean);
  };

  const handleTextareaKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      submitDraft();
    }
  };

  const handleDragStart = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (vp.isDesktop) return;
    dragStartRef.current = { y: e.clientY, t: performance.now() };
    setDragging(true);
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };

  const handleDragMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragStartRef.current) return;
    setDragY(Math.max(0, e.clientY - dragStartRef.current.y));
  };

  const handleDragEnd = (e: ReactPointerEvent<HTMLDivElement>) => {
    const start = dragStartRef.current;
    dragStartRef.current = null;
    if (!start) {
      setDragging(false);
      setDragY(0);
      return;
    }
    const dy = Math.max(0, e.clientY - start.y);
    const dt = Math.max(1, performance.now() - start.t);
    const vel = dy / dt;
    setDragging(false);
    setDragY(0);
    if (dy > 64 || vel > 0.45) {
      onClose();
    }
  };

  const phoneMaxHeight =
    !vp.isDesktop && vp.keyboardOffset > 0 && vp.vvHeight !== null
      ? `${Math.max(220, Math.min(Math.round(vp.vvHeight * 0.48), vp.vvHeight - 96))}px`
      : '48dvh';

  const renderProposalStatus = (item: ChatAiProposalItem, isLivePending: boolean) => {
    if (isLivePending && activeState?.phase === 'confirm' && !activeState.plan.blocked) {
      return (
        <div className="grid grid-cols-2 gap-2 pt-1">
          <button
            type="button"
            onClick={onCancelProposal}
            className="h-11 min-h-[44px] rounded-[10px] bg-[var(--jx-surface)] border border-[var(--jx-border)] text-[13px] font-medium text-[var(--jx-text)] hover:bg-[var(--jx-surface-2)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onApplyProposal}
            className={`h-11 min-h-[44px] rounded-[10px] text-[13px] font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
              activeState.destructive
                ? 'bg-[#EF4444] text-white'
                : 'bg-[var(--jx-accent)] text-[var(--jx-on-accent)]'
            }`}
          >
            Apply
          </button>
        </div>
      );
    }

    if (isLivePending && activeState?.phase === 'applying') {
      return (
        <div className="space-y-2.5 pt-0.5">
          <AiEditProgress
            steps={activeState.steps}
            activeStepIndex={activeState.activeStepIndex}
            completedSteps={activeState.completedSteps}
            statusDetail={activeState.statusDetail}
            retryNotice={activeState.retryNotice}
            startedAt={applyingStartedAt}
          />
          <button
            type="button"
            onClick={onCancelActive}
            className="jx-ai-tap w-full h-9 rounded-[10px] bg-[var(--jx-surface)] border border-[var(--jx-border)] text-[12px] font-medium text-[var(--jx-text)] hover:bg-[var(--jx-surface-2)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            Cancel
          </button>
        </div>
      );
    }

    if (item.status === 'applied') {
      const canShowUndo = Boolean(item.undoable) && undoCount > 0;
      return (
        <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--jx-border)]">
          <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-emerald-600 dark:text-emerald-400">
            <Check className="w-3.5 h-3.5" />
            <span>Applied</span>
          </span>
          {canShowUndo && (
            <button
              type="button"
              disabled={busy}
              onClick={onUndo}
              className="h-11 min-h-[44px] px-3 rounded-[10px] bg-[var(--jx-surface)] border border-[var(--jx-border)] text-[12.5px] font-medium text-[var(--jx-text)] inline-flex items-center gap-1.5 disabled:opacity-45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            >
              <Undo2 className="w-3.5 h-3.5" />
              <span>Undo</span>
            </button>
          )}
        </div>
      );
    }

    if (item.status === 'cancelled') {
      return (
        <p className="text-[11px] text-[var(--jx-text-3)] pt-1.5 border-t border-[var(--jx-border)]">
          Cancelled
        </p>
      );
    }

    if (item.status === 'superseded') {
      return (
        <p className="text-[11px] text-[var(--jx-text-3)] pt-1.5 border-t border-[var(--jx-border)]">
          Replaced by newer request
        </p>
      );
    }

    if (item.status === 'failed') {
      return (
        <p className="text-[11px] text-rose-500 pt-1.5 border-t border-[var(--jx-border)]">
          Not applied
        </p>
      );
    }

    // Orphans if reloaded with a stale pending status without an active live proposal
    if (!isLivePending) {
      return (
        <p className="text-[11px] text-[var(--jx-text-3)] pt-1.5 border-t border-[var(--jx-border)]">
          Expired — ask again to apply
        </p>
      );
    }

    return null;
  };

  const hasConversation = items.length > 0 || activeState !== null;

  return (
    <aside
      role="region"
      aria-label="AI Edit chat"
      onClick={(e) => e.stopPropagation()}
      className="jx-ai jx-ai-panel fixed inset-x-0 z-[45] flex flex-col bg-[var(--jx-surface)] border-t border-[var(--jx-border)] rounded-t-[16px] overflow-hidden md:left-auto md:right-0 md:bottom-0 md:w-[380px] md:max-h-none md:rounded-none md:border-t-0 md:border-l"
      style={
        vp.isDesktop
          ? {
              top: 'calc(52px + env(safe-area-inset-top))',
              bottom: 0,
            }
          : {
              bottom: `${vp.keyboardOffset}px`,
              maxHeight: isCompact ? 'none' : phoneMaxHeight,
              transform: dragY > 0 ? `translate3d(0, ${dragY}px, 0)` : undefined,
              transition: dragging ? 'none' : 'transform 180ms ease-out',
            }
      }
    >
      {/* Mobile drag handle */}
      <div
        onPointerDown={handleDragStart}
        onPointerMove={handleDragMove}
        onPointerUp={handleDragEnd}
        onPointerCancel={handleDragEnd}
        className="pt-2 pb-0.5 flex justify-center cursor-grab active:cursor-grabbing touch-none md:hidden shrink-0"
      >
        <div className="w-9 h-1 rounded-full bg-white/25" />
      </div>

      {/* Header — 52px */}
      <header className="h-[52px] px-2 flex items-center justify-between gap-2 border-b border-[var(--jx-border)] shrink-0 relative">
        <div className="flex items-center gap-2 min-w-0 pl-1">
          <div className="w-7 h-7 rounded-full bg-[var(--jx-accent)]/12 border border-[var(--jx-accent)]/25 flex items-center justify-center shrink-0">
            <Sparkles className="w-3.5 h-3.5 text-[var(--jx-accent)]" />
          </div>
          <h2 className="text-[14px] font-display font-semibold text-[var(--jx-text)] leading-tight truncate">
            AI Edit
          </h2>
          <span
            className={`px-2 py-0.5 rounded-full text-[11px] font-medium leading-none shrink-0 ${statusPillClass}`}
          >
            {headerStatus}
          </span>
        </div>

        <div className="flex items-center gap-0.5 shrink-0">
          {isCompact && (
            <button
              type="button"
              onClick={() => setExpandedForNonce(focusKey)}
              className="h-11 min-h-[44px] px-2.5 rounded-[10px] text-[12px] font-semibold text-[var(--jx-accent)] hover:bg-[var(--jx-surface-2)] whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            >
              Show chat
            </button>
          )}
          <button
            type="button"
            disabled={items.length === 0}
            onClick={() => setConfirmClearOpen(true)}
            aria-label="Clear chat"
            className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-[10px] flex items-center justify-center text-[var(--jx-text-2)] hover:text-[#EF4444] hover:bg-[var(--jx-surface-2)] disabled:opacity-35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            <Trash2 className="w-4 h-4" strokeWidth={1.75} />
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close AI Edit"
            className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-[10px] flex items-center justify-center text-[var(--jx-text-2)] hover:text-[var(--jx-text)] hover:bg-[var(--jx-surface-2)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            <X className="w-4 h-4" strokeWidth={2} />
          </button>
        </div>
      </header>

      {/* Centered opaque confirm clear dialog (no blur) */}
      {confirmClearOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Clear chat confirmation"
          onClick={() => setConfirmClearOpen(false)}
          className="fixed inset-0 z-[60] bg-black/60 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[320px] rounded-[14px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-3"
          >
            <h3 className="text-[15px] font-display font-semibold text-[var(--jx-text)]">
              Clear chat?
            </h3>
            <p className="text-[13px] text-[var(--jx-text-2)] leading-snug">
              This removes the saved chat history for this video.
            </p>
            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                onClick={() => setConfirmClearOpen(false)}
                className="h-11 min-h-[44px] rounded-[10px] bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[13px] font-medium text-[var(--jx-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmClearOpen(false);
                  onClearChat();
                }}
                className="h-11 min-h-[44px] rounded-[10px] bg-[#EF4444] text-white text-[13px] font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
              >
                Clear
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Messages area */}
      {!isCompact && (
      <div
        ref={scrollRef}
        onScroll={() => {
          const el = scrollRef.current;
          if (!el) return;
          nearBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
        }}
        className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-3 py-3 space-y-2.5"
      >
        {!hasConversation ? (
          <div className="jx-ai-msg space-y-2.5">
            <p className="text-[13px] text-[var(--jx-text-2)] leading-relaxed px-0.5">
              Tell me what to change in your video.
            </p>
            <div className="flex flex-col gap-[6px]">
              {displayChips.map((chip) => (
                <button
                  key={chip.id}
                  type="button"
                  disabled={inputLocked}
                  onClick={() => {
                    nearBottomRef.current = true;
                    onSubmitPrompt(chip.prompt);
                  }}
                  className="jx-ai-tap-row w-full h-10 px-3 rounded-[10px] bg-[var(--jx-surface-2)] border border-[var(--jx-border)] hover:border-[var(--jx-accent)]/45 text-[12px] font-medium text-[var(--jx-text)] flex items-center gap-2 text-left disabled:opacity-45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                >
                  {renderSuggestionIcon(chip.id)}
                  <span className="truncate">{chip.label}</span>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <>
            {items.map((item) => {
              if (item.role === 'user') {
                return (
                  <div key={item.id} className="jx-ai-msg flex justify-end">
                    <div className="max-w-[85%] rounded-[12px] bg-[var(--jx-accent)]/12 border border-[var(--jx-accent)]/25 px-3 py-2 text-[13px] text-[var(--jx-text)] leading-relaxed break-words">
                      {item.selectionTag && (
                        <p className="text-[11px] font-medium text-[var(--jx-accent)] mb-0.5 truncate">
                          {item.selectionTag}
                        </p>
                      )}
                      {item.text}
                    </div>
                  </div>
                );
              }

              if (item.kind === 'text') {
                return (
                  <div key={item.id} className="jx-ai-msg flex items-start gap-2">
                    <div className="w-5 h-5 rounded-full bg-[var(--jx-accent)]/10 border border-[var(--jx-accent)]/20 flex items-center justify-center shrink-0 mt-0.5">
                      <Sparkles className="w-3 h-3 text-[var(--jx-accent)]" />
                    </div>
                    <div className="flex-1 min-w-0 rounded-[12px] bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 py-2.5 text-[13px] text-[var(--jx-text)] leading-relaxed break-words">
                      {item.text}
                    </div>
                  </div>
                );
              }

              if (item.kind === 'notice') {
                return (
                  <div key={item.id} className="jx-ai-msg flex items-start gap-2">
                    <div className="w-5 h-5 rounded-full bg-[var(--jx-surface-2)] border border-[var(--jx-border)] flex items-center justify-center shrink-0 mt-0.5">
                      <Info
                        className={`w-3 h-3 ${
                          item.tone === 'warn' ? 'text-amber-500' : 'text-[var(--jx-text-2)]'
                        }`}
                      />
                    </div>
                    <div
                      className={`flex-1 min-w-0 rounded-[12px] px-3 py-2.5 text-[13px] leading-relaxed ${
                        item.tone === 'warn'
                          ? 'bg-amber-500/10 border border-amber-500/30 text-[var(--jx-text)]'
                          : 'bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[var(--jx-text-2)]'
                      }`}
                    >
                      {item.text}
                    </div>
                  </div>
                );
              }

              // proposal card
              const isLivePending =
                item.id === livePendingProposalId &&
                (activeState?.phase === 'confirm' || activeState?.phase === 'applying');

              return (
                <div key={item.id} className="jx-ai-msg flex items-start gap-2">
                  <div className="w-5 h-5 rounded-full bg-[var(--jx-accent)]/10 border border-[var(--jx-accent)]/20 flex items-center justify-center shrink-0 mt-0.5">
                    <Sparkles className="w-3 h-3 text-[var(--jx-accent)]" />
                  </div>
                  <div className="flex-1 min-w-0 rounded-[12px] bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3 space-y-2.5">
                    <div className="space-y-0.5">
                      <p className="text-[13px] font-semibold text-[var(--jx-text)] leading-snug">
                        {item.title}
                      </p>
                      {item.summary && item.summary !== item.title && (
                        <p className="text-[12px] text-[var(--jx-text-2)] leading-relaxed">
                          {item.summary}
                        </p>
                      )}
                    </div>

                    {isLivePending && activeState?.phase === 'confirm' && !activeState.plan.blocked ? (
                      <ChangeSteps
                        steps={activeState.plan.steps}
                        aiCallsText={activeState.plan.aiCallsText}
                        voiceCostText={activeState.plan.voiceCostText}
                        warnings={activeState.plan.warnings}
                        compact
                      />
                    ) : !(isLivePending && activeState?.phase === 'applying') ? (
                      <ChangeSteps
                        steps={item.steps}
                        costLine={item.costLine}
                        warnings={item.warnings}
                        compact
                      />
                    ) : null}

                    {renderProposalStatus(item, isLivePending)}
                  </div>
                </div>
              );
            })}

            {/* Live active non-proposal states from ChangeSheetState */}
            {activeState?.phase === 'routing' && (
              <div className="jx-ai-msg flex items-start gap-2">
                <div className="w-5 h-5 rounded-full bg-[var(--jx-accent)]/10 border border-[var(--jx-accent)]/20 flex items-center justify-center shrink-0 mt-0.5">
                  <Sparkles className="w-3 h-3 text-[var(--jx-accent)]" />
                </div>
                <div className="flex-1 min-w-0 rounded-[12px] bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 py-2.5 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="inline-flex items-center gap-1 shrink-0" aria-hidden="true">
                      <span className="jx-ai-dot w-1.5 h-1.5 rounded-full bg-[var(--jx-accent)]" />
                      <span className="jx-ai-dot w-1.5 h-1.5 rounded-full bg-[var(--jx-accent)]" />
                      <span className="jx-ai-dot w-1.5 h-1.5 rounded-full bg-[var(--jx-accent)]" />
                    </span>
                    <span className="text-[13px] text-[var(--jx-text-2)] truncate">
                      Reading your request
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={onCancelActive}
                    className="jx-ai-tap h-9 px-2.5 rounded-[10px] bg-[var(--jx-surface)] border border-[var(--jx-border)] text-[12px] font-medium text-[var(--jx-text)] shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}

            {activeState?.phase === 'clarify' && (
              <div className="jx-ai-msg flex items-start gap-2">
                <div className="w-5 h-5 rounded-full bg-[var(--jx-accent)]/10 border border-[var(--jx-accent)]/20 flex items-center justify-center shrink-0 mt-0.5">
                  <Sparkles className="w-3 h-3 text-[var(--jx-accent)]" />
                </div>
                <div className="flex-1 min-w-0 rounded-[12px] bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3 space-y-2.5">
                  <p className="text-[13px] font-medium text-[var(--jx-text)] leading-relaxed">
                    {activeState.intent.question || 'Which change did you mean?'}
                  </p>

                  {activeState.intent.options && activeState.intent.options.length > 0 && (
                    <div className="space-y-2">
                      {activeState.intent.options.map((opt) => (
                        <button
                          key={opt}
                          type="button"
                          onClick={() => onClarifyAnswer(opt)}
                          className="jx-ai-tap w-full min-h-[36px] rounded-[10px] bg-[var(--jx-surface)] border border-[var(--jx-border)] hover:border-[var(--jx-accent)]/55 px-3 py-1.5 text-left text-[12px] font-medium text-[var(--jx-text)]"
                        >
                          {opt}
                        </button>
                      ))}
                    </div>
                  )}

                  <div className="flex items-center gap-2 pt-0.5">
                    <input
                      type="text"
                      maxLength={200}
                      value={clarifyFreeText}
                      onChange={(e) => setClarifyFreeText(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && clarifyFreeText.trim()) {
                          e.preventDefault();
                          const ans = clarifyFreeText.trim();
                          setClarifyFreeText('');
                          onClarifyAnswer(ans);
                        }
                      }}
                      placeholder="Or type your answer..."
                      className="flex-1 min-w-0 h-9 rounded-[10px] bg-[var(--jx-surface)] border border-[var(--jx-border)] px-2.5 text-[13px] text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                    />
                    <button
                      type="button"
                      disabled={!clarifyFreeText.trim()}
                      onClick={() => {
                        const ans = clarifyFreeText.trim();
                        if (!ans) return;
                        setClarifyFreeText('');
                        onClarifyAnswer(ans);
                      }}
                      aria-label="Send clarification"
                      className="jx-ai-tap h-9 px-3 rounded-[10px] bg-[var(--jx-accent)] text-[var(--jx-on-accent)] text-[12px] font-semibold disabled:opacity-40"
                    >
                      Send
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={onCancelProposal}
                    className="jx-ai-tap h-9 px-1 text-[12px] text-[var(--jx-text-3)] hover:text-[var(--jx-text)]"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}

            {activeState?.phase === 'confirm' && activeState.plan.blocked && (
              <div className="jx-ai-msg flex items-start gap-2">
                <div className="w-5 h-5 rounded-full bg-[var(--jx-accent)]/10 border border-[var(--jx-accent)]/20 flex items-center justify-center shrink-0 mt-0.5">
                  <Sparkles className="w-3 h-3 text-[var(--jx-accent)]" />
                </div>
                <div className="flex-1 min-w-0 rounded-[12px] bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3 space-y-2 text-[13px] text-[var(--jx-text)] leading-relaxed">
                  {activeState.intent.action === 'unsupported' ? (
                    <>
                      <p>
                        {activeState.plan.blockedReason ||
                          activeState.intent.reason ||
                          "This change isn't supported yet."}
                      </p>
                      <p className="text-[12px] text-[var(--jx-text-2)]">{UNSUPPORTED_HELPER_LINE}</p>
                    </>
                  ) : activeState.plan.title === 'Nothing changed' ? (
                    <p>
                      {activeState.plan.blockedReason?.startsWith('Nothing changed')
                        ? activeState.plan.blockedReason
                        : `Nothing changed — ${
                            activeState.plan.blockedReason || 'the video already matches that.'
                          }`}
                    </p>
                  ) : (
                    <p>{activeState.plan.blockedReason || activeState.plan.summaryLine}</p>
                  )}
                  <button
                    type="button"
                    onClick={onDismissBlockedOrError}
                    className="jx-ai-tap h-9 px-3 rounded-[10px] bg-[var(--jx-surface)] border border-[var(--jx-border)] text-[12px] font-medium text-[var(--jx-text-2)]"
                  >
                    OK
                  </button>
                </div>
              </div>
            )}

            {activeState?.phase === 'error' && (
              <div className="jx-ai-msg flex items-start gap-2">
                <div className="w-5 h-5 rounded-full bg-rose-500/12 border border-rose-500/25 flex items-center justify-center shrink-0 mt-0.5">
                  <Sparkles className="w-3 h-3 text-rose-500" />
                </div>
                <div className="flex-1 min-w-0 space-y-2">
                  {activeState.completedSteps > 0 && (
                    <p className="text-[12px] text-[var(--jx-text-2)] rounded-[12px] bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 py-2">
                      Finished {activeState.completedSteps} step
                      {activeState.completedSteps === 1 ? '' : 's'} — those changes are saved.
                    </p>
                  )}
                  <PlanErrorCard
                    error={
                      isAdmin
                        ? activeState.error
                        : { ...activeState.error, details: undefined }
                    }
                    onRetry={onRetry}
                    onOpenModelPicker={onOpenModelPicker}
                    onSwitchModel={onSwitchModel}
                    onDismiss={onDismissBlockedOrError}
                  />
                </div>
              </div>
            )}
          </>
        )}
      </div>

      )}

      {/* Horizontal suggestion strip once messages exist */}
      {!isCompact && hasConversation && displayChips.length > 0 && (
        <div className="shrink-0 px-3 py-1 border-t border-[var(--jx-border)] flex items-center gap-2 overflow-x-auto">
          {displayChips.map((chip) => (
            <button
              key={chip.id}
              type="button"
              disabled={inputLocked}
              onClick={() => {
                nearBottomRef.current = true;
                onSubmitPrompt(chip.prompt);
              }}
              className="jx-ai-tap h-9 px-2.5 rounded-[10px] bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[12px] font-medium text-[var(--jx-text-2)] hover:text-[var(--jx-text)] hover:border-[var(--jx-accent)]/45 whitespace-nowrap shrink-0 disabled:opacity-45"
            >
              {chip.label}
            </button>
          ))}
        </div>
      )}

      {/* Input bar (textarea + send button inside one rounded bar) */}
      <div
        className="shrink-0 px-3 pt-2 border-t border-[var(--jx-border)] bg-[var(--jx-surface)]"
        style={{
          paddingBottom:
            vp.keyboardOffset > 0
              ? '0.5rem'
              : 'max(0.5rem, env(safe-area-inset-bottom))',
        }}
      >
        {selection && (
          <div className="mb-2 flex items-center gap-2 rounded-[10px] bg-[var(--jx-surface-2)] border border-[var(--jx-border)] pl-2.5 pr-0.5 min-h-[44px] min-w-0">
            <ScanSearch className="w-3.5 h-3.5 text-[var(--jx-accent)] shrink-0" />
            <span className="flex-1 min-w-0 truncate text-[12px] text-[var(--jx-text)]">
              {formatSelectionLabel(selection)}
            </span>
            {onSelectAgain && (
              <button
                type="button"
                onClick={onSelectAgain}
                className="shrink-0 whitespace-nowrap min-h-[44px] px-2 text-[11px] font-semibold text-[var(--jx-accent)] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] rounded"
              >
                Select again
              </button>
            )}
            {onClearSelection && (
              <button
                type="button"
                onClick={onClearSelection}
                aria-label="Clear selection"
                className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-[8px] flex items-center justify-center text-[var(--jx-text-3)] hover:text-[var(--jx-text)] shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        )}
        {disabledEditReason && (
          <p className="text-[11px] text-[var(--jx-text-3)] pb-1.5">{disabledEditReason}</p>
        )}
        <div className="flex items-end gap-1.5 rounded-[12px] bg-[var(--jx-surface-2)] border border-[var(--jx-border)] pl-3 pr-1 py-1 focus-within:border-[var(--jx-accent)]/60 focus-within:ring-2 focus-within:ring-[var(--jx-accent)]/25">
          <textarea
            ref={localTextareaRef}
            rows={1}
            value={draft}
            disabled={inputLocked}
            maxLength={EDIT_LIMITS.maxRequestChars}
            onChange={(e) => onDraftChange(e.target.value)}
            onKeyDown={handleTextareaKeyDown}
            placeholder="Ask anything..."
            aria-label="Ask AI to edit your video"
            className="flex-1 min-w-0 min-h-[44px] max-h-[104px] resize-none bg-transparent border-0 py-2.5 text-[14px] text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] disabled:opacity-50 focus:outline-none leading-snug"
          />
          <button
            type="button"
            disabled={!canSend}
            onClick={submitDraft}
            aria-label="Send edit request"
            className={`w-11 h-11 min-w-[44px] min-h-[44px] rounded-[10px] flex items-center justify-center shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
              canSend
                ? 'bg-[var(--jx-accent)] text-[var(--jx-on-accent)]'
                : 'bg-[var(--jx-surface)] border border-[var(--jx-border)] text-[var(--jx-text-3)] opacity-55'
            }`}
          >
            <Send className="w-4 h-4" />
          </button>
        </div>
      </div>
    </aside>
  );
}
