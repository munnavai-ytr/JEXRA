'use client';

import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import {
  ArrowUp,
  Check,
  ChevronLeft,
  ScanSearch,
  Square,
  SquarePen,
  Undo2,
  X,
} from 'lucide-react';
import {
  EDIT_LIMITS,
  formatSelectionLabel,
  type ChatAiProposalItem,
  type ChatItem,
  type RegionSelection,
} from '@/lib/edit';
import type { ChangeSheetState } from '@/components/new/ChangeSheet';
import { ChangeSteps } from '@/components/new/ChangeSteps';
import { PlanErrorCard } from '@/components/new/PlanErrorCard';
import { AiEditStatus } from './AiEditStatus';

interface AiEditPanelProps {
  open: boolean;
  items: readonly ChatItem[];
  activeState: ChangeSheetState | null;
  draft: string;
  starterIdeas: readonly string[];
  starterIdeasLoading?: boolean;
  followUpIdeas?: readonly string[];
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
  onRequestStarterIdeas?: () => void;
  language?: string;
  onClose: () => void;
}

export function AiEditPanel({
  open,
  items,
  activeState,
  draft,
  starterIdeas,
  starterIdeasLoading = false,
  followUpIdeas = [],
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
  onRequestStarterIdeas,
  language,
  onClose,
}: AiEditPanelProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const localTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const nearBottomRef = useRef<boolean>(true);
  const applyingStartedAtRef = useRef<number | null>(null);

  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [clarifyFreeText, setClarifyFreeText] = useState('');
  const [expandedForNonce, setExpandedForNonce] = useState<number | null>(null);
  const [applyingStartedAt, setApplyingStartedAt] = useState<number | null>(null);
  const [liveStatusText, setLiveStatusText] = useState<string>('');
  const [vp, setVp] = useState<{
    isDesktop: boolean;
    keyboardOffset: number;
  }>({
    isDesktop: false,
    keyboardOffset: 0,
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

  // Lazily request AI starter ideas only when the empty panel opens
  const emptyConversation = items.length === 0 && activeState === null;
  useEffect(() => {
    if (!open || !emptyConversation) return;
    onRequestStarterIdeas?.();
  }, [open, emptyConversation, onRequestStarterIdeas]);

  // Responsive breakpoint + visualViewport keyboard tracking (no page layout shift)
  useEffect(() => {
    if (!open || typeof window === 'undefined') return;
    const mq = window.matchMedia('(min-width: 768px)');
    const measure = () => {
      const isDesktop = mq.matches;
      const visual = window.visualViewport;
      if (isDesktop || !visual) {
        setVp({ isDesktop, keyboardOffset: 0 });
        return;
      }
      const kb = Math.max(0, Math.round(window.innerHeight - (visual.height + visual.offsetTop)));
      setVp({
        isDesktop: false,
        keyboardOffset: kb,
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

  // Auto-size textarea up to ~6 lines
  useEffect(() => {
    const el = localTextareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const nextH = Math.min(144, Math.max(40, el.scrollHeight));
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

  // Smart auto-scroll: stick to bottom when near bottom and on active progress updates
  useEffect(() => {
    if (!open) return;
    const el = scrollRef.current;
    if (!el || !nearBottomRef.current) return;
    el.scrollTop = el.scrollHeight;
  }, [open, items.length, activeState?.phase, liveStatusText, confirmClearOpen]);

  // Reset transient clarify input whenever leaving clarify phase
  useEffect(() => {
    if (activeState?.phase === 'clarify') return;
    Promise.resolve().then(() => setClarifyFreeText(''));
  }, [activeState?.phase]);

  if (!open) return null;

  // Identify latest pending proposal
  let livePendingProposalId: string | null = null;
  for (let i = items.length - 1; i >= 0; i -= 1) {
    const entry = items[i];
    if (entry.role === 'ai' && entry.kind === 'proposal' && entry.status === 'pending') {
      livePendingProposalId = entry.id;
      break;
    }
  }

  const isAiWorking =
    activeState?.phase === 'routing' || activeState?.phase === 'applying';
  const inputLocked =
    busy ||
    Boolean(disabledEditReason) ||
    isAiWorking;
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

  const renderProposalStatus = (item: ChatAiProposalItem, isLivePending: boolean) => {
    if (isLivePending && activeState?.phase === 'confirm' && !activeState.plan.blocked) {
      return (
        <div className="space-y-1.5 pt-1">
          <div className="grid grid-cols-2 gap-2">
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
              Approve
            </button>
          </div>
          <p className="text-[11.5px] text-[var(--jx-text-3)]">
            Type to change the plan.
          </p>
        </div>
      );
    }

    if (isLivePending && activeState?.phase === 'applying') {
      return null;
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
  const fullScreenPhone = !vp.isDesktop && !isCompact;

  return (
    <aside
      role="region"
      aria-label="AI Edit chat"
      onClick={(e) => e.stopPropagation()}
      className={`jx-ai jx-ai-panel fixed inset-x-0 z-[45] flex flex-col bg-[var(--jx-surface)] overflow-hidden md:left-auto md:right-0 md:bottom-0 md:w-[380px] md:border-l md:border-[var(--jx-border)] ${
        fullScreenPhone
          ? 'top-0'
          : isCompact && !vp.isDesktop
            ? 'border-t border-[var(--jx-border)]'
            : ''
      }`}
      style={
        vp.isDesktop
          ? {
              top: 'calc(52px + env(safe-area-inset-top))',
              bottom: 0,
            }
          : {
              bottom: `${vp.keyboardOffset}px`,
            }
      }
    >
      {/* Header — 52px (+ safe-area top on full-screen phones) */}
      <header
        className="px-2 flex items-center justify-between gap-2 border-b border-[var(--jx-border)] shrink-0"
        style={
          fullScreenPhone
            ? {
                minHeight: 'calc(52px + env(safe-area-inset-top))',
                paddingTop: 'env(safe-area-inset-top)',
              }
            : {
                height: '52px',
              }
        }
      >
        <div className="flex items-center gap-1 min-w-0">
          <button
            type="button"
            onClick={onClose}
            aria-label="Close AI Edit"
            className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center text-[var(--jx-text-2)] hover:text-[var(--jx-text)] hover:bg-[var(--jx-surface-2)] shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            <ChevronLeft className="w-5 h-5 md:hidden" strokeWidth={2} />
            <X className="w-4 h-4 hidden md:block" strokeWidth={2} />
          </button>
          <h2 className="text-[15px] font-display font-semibold text-[var(--jx-text)] leading-tight truncate">
            AI Edit
          </h2>
        </div>

        <button
          type="button"
          disabled={items.length === 0}
          onClick={() => setConfirmClearOpen(true)}
          aria-label="New chat"
          className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center text-[var(--jx-text-2)] hover:text-[var(--jx-text)] hover:bg-[var(--jx-surface-2)] disabled:opacity-35 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
        >
          <SquarePen className="w-4 h-4" strokeWidth={1.75} />
        </button>
      </header>

      {/* Centered opaque confirm clear dialog (no blur) */}
      {confirmClearOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Start a new chat confirmation"
          onClick={() => setConfirmClearOpen(false)}
          className="fixed inset-0 z-[60] bg-black/60 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[320px] rounded-[16px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-3"
          >
            <h3 className="text-[15px] font-display font-semibold text-[var(--jx-text)]">
              Start a new chat?
            </h3>
            <p className="text-[13px] text-[var(--jx-text-2)] leading-snug">
              This clears the saved chat for this video.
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
          className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 py-4"
        >
          {!hasConversation ? (
            <div className="jx-ai-msg min-h-full max-w-[720px] mx-auto w-full flex flex-col items-center justify-center pb-10">
              <p className="text-[20px] font-display font-semibold text-[var(--jx-text)] text-center leading-snug">
                What would you like to change?
              </p>
              {starterIdeasLoading ? (
                <p className="mt-4 text-[13px] text-[var(--jx-text-3)] text-center">
                  Preparing ideas for your video…
                </p>
              ) : starterIdeas.length > 0 ? (
                <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
                  {starterIdeas.map((idea) => (
                    <button
                      key={idea}
                      type="button"
                      disabled={inputLocked}
                      onClick={() => {
                        nearBottomRef.current = true;
                        onSubmitPrompt(idea);
                      }}
                      className="jx-ai-tap min-h-[40px] px-4 py-1.5 rounded-full bg-[var(--jx-surface-2)] border border-[var(--jx-border)] hover:border-zinc-400 dark:hover:border-white/25 text-[13px] font-medium text-[var(--jx-text)] disabled:opacity-45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                    >
                      {idea}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          ) : (
            <div className="max-w-[720px] mx-auto w-full space-y-5">
              {items.map((item) => {
                if (item.role === 'user') {
                  return (
                    <div key={item.id} className="jx-ai-msg flex justify-end">
                      <div className="max-w-[85%] rounded-[18px] bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3.5 py-2.5 text-[15px] text-[var(--jx-text)] leading-relaxed break-words">
                        {item.selectionTag && (
                          <p className="text-[11.5px] font-medium text-[var(--jx-text-3)] mb-1 truncate">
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
                    <div
                      key={item.id}
                      className="jx-ai-msg w-full text-[15px] text-[var(--jx-text)] leading-relaxed whitespace-pre-wrap break-words"
                    >
                      {item.text}
                    </div>
                  );
                }

                if (item.kind === 'notice') {
                  return (
                    <p
                      key={item.id}
                      className={`jx-ai-msg text-[13px] leading-relaxed ${
                        item.tone === 'warn'
                          ? 'text-[var(--jx-accent)]'
                          : 'text-[var(--jx-text-3)]'
                      }`}
                    >
                      {item.text}
                    </p>
                  );
                }

                // proposal card
                const isLivePending =
                  item.id === livePendingProposalId &&
                  (activeState?.phase === 'confirm' || activeState?.phase === 'applying');

                return (
                  <div
                    key={item.id}
                    className="jx-ai-msg rounded-[16px] bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3.5 space-y-2.5"
                  >
                    <div className="space-y-1">
                      <p className="text-[14px] font-semibold text-[var(--jx-text)] leading-snug">
                        {item.title}
                      </p>
                      {item.summary && item.summary !== item.title && (
                        <p className="text-[13px] text-[var(--jx-text-2)] leading-relaxed">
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
                );
              })}

              {activeState?.phase === 'clarify' && (
                <div className="jx-ai-msg rounded-[16px] bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3.5 space-y-2.5">
                  <p className="text-[14px] font-medium text-[var(--jx-text)] leading-relaxed">
                    {activeState.intent.question || 'Which change did you mean?'}
                  </p>

                  {activeState.intent.options && activeState.intent.options.length > 0 && (
                    <div className="space-y-2">
                      {activeState.intent.options.map((opt) => (
                        <button
                          key={opt}
                          type="button"
                          onClick={() => onClarifyAnswer(opt)}
                          className="w-full min-h-[44px] rounded-[10px] bg-[var(--jx-surface)] border border-[var(--jx-border)] hover:border-zinc-400 dark:hover:border-white/25 px-3 py-2 text-left text-[13px] font-medium text-[var(--jx-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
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
                      className="flex-1 min-w-0 h-11 rounded-[10px] bg-[var(--jx-surface)] border border-[var(--jx-border)] px-3 text-[13px] text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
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
                      className="h-11 min-h-[44px] px-3.5 rounded-[10px] bg-[var(--jx-accent)] text-[var(--jx-on-accent)] text-[13px] font-semibold disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                    >
                      Send
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={onCancelProposal}
                    className="min-h-[44px] px-1 text-[13px] text-[var(--jx-text-3)] hover:text-[var(--jx-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] rounded"
                  >
                    Cancel
                  </button>
                </div>
              )}

              {activeState?.phase === 'confirm' && activeState.plan.blocked && (
                <div className="jx-ai-msg rounded-[16px] bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3.5 space-y-2.5 text-[14px] text-[var(--jx-text)] leading-relaxed">
                  {activeState.intent.action === 'unsupported' ? (
                    <p>
                      {activeState.plan.blockedReason ||
                        activeState.intent.reason ||
                        "This change isn't supported yet."}
                    </p>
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
                    className="h-11 min-h-[44px] px-4 rounded-[10px] bg-[var(--jx-surface)] border border-[var(--jx-border)] text-[13px] font-medium text-[var(--jx-text-2)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                  >
                    OK
                  </button>
                </div>
              )}

              {activeState?.phase === 'error' && (
                <div className="jx-ai-msg space-y-2">
                  {activeState.completedSteps > 0 && (
                    <p className="text-[13px] text-[var(--jx-text-2)] rounded-[16px] bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3.5 py-2.5">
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
              )}

              {/* Real-time progress line at end of message list */}
              {isAiWorking && activeState && (
                <AiEditStatus
                  phase={activeState.phase}
                  steps={activeState.phase === 'applying' ? activeState.steps : undefined}
                  activeStepIndex={activeState.phase === 'applying' ? activeState.activeStepIndex : -1}
                  completedSteps={activeState.phase === 'applying' ? activeState.completedSteps : 0}
                  statusDetail={activeState.phase === 'applying' ? activeState.statusDetail : undefined}
                  retryNotice={activeState.phase === 'applying' ? activeState.retryNotice : null}
                  startedAt={activeState.phase === 'applying' ? applyingStartedAt : null}
                  language={
                    language ??
                    (activeState.requestText && /[\u0980-\u09FF]/.test(activeState.requestText)
                      ? 'bn'
                      : undefined)
                  }
                  onStatusTextChange={setLiveStatusText}
                />
              )}
            </div>
          )}
        </div>
      )}

      {/* Claude-style composer card */}
      <div
        className="shrink-0 px-3 pt-1 bg-[var(--jx-surface)]"
        style={{
          paddingBottom:
            vp.keyboardOffset > 0
              ? '0.5rem'
              : 'max(0.75rem, env(safe-area-inset-bottom))',
        }}
      >
        <div className="max-w-[720px] mx-auto w-full">
          {items.length > 0 &&
            !isCompact &&
            !isAiWorking &&
            activeState?.phase !== 'confirm' &&
            activeState?.phase !== 'clarify' &&
            followUpIdeas.length > 0 && (
              <div className="overflow-x-auto jx-ai-ideas-scroll flex items-center gap-2 pb-2">
                {followUpIdeas.map((idea) => (
                  <button
                    key={idea}
                    type="button"
                    disabled={inputLocked}
                    onClick={() => {
                      nearBottomRef.current = true;
                      onSubmitPrompt(idea);
                    }}
                    className="shrink-0 whitespace-nowrap h-9 min-h-[36px] px-3 rounded-full bg-[var(--jx-surface-2)] border border-[var(--jx-border)] hover:border-zinc-400 dark:hover:border-white/25 text-[12.5px] font-medium text-[var(--jx-text-2)] hover:text-[var(--jx-text)] disabled:opacity-45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                  >
                    {idea}
                  </button>
                ))}
              </div>
            )}
          {disabledEditReason && (
            <p className="text-[12px] text-[var(--jx-text-3)] pb-1.5 px-1">
              {disabledEditReason}
            </p>
          )}
          <div className="rounded-[26px] bg-[var(--jx-surface-2)] border border-[var(--jx-border)] focus-within:border-zinc-400 dark:focus-within:border-white/25 px-3.5 py-2">
            {(selection || isCompact) && (
              <div className="flex items-center justify-between gap-2 pb-1.5 min-w-0">
                {selection ? (
                  <div className="flex items-center gap-1.5 min-w-0 flex-1">
                    <ScanSearch className="w-3.5 h-3.5 text-[var(--jx-accent)] shrink-0" />
                    <span className="truncate text-[12px] text-[var(--jx-text-2)]">
                      {formatSelectionLabel(selection)}
                    </span>
                    {onSelectAgain && (
                      <button
                        type="button"
                        onClick={onSelectAgain}
                        className="jx-ai-tap shrink-0 whitespace-nowrap min-h-[36px] px-1.5 text-[12px] font-semibold text-[var(--jx-accent)] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] rounded"
                      >
                        Select again
                      </button>
                    )}
                    {onClearSelection && (
                      <button
                        type="button"
                        onClick={onClearSelection}
                        aria-label="Clear selection"
                        className="jx-ai-tap w-9 h-9 rounded-full flex items-center justify-center text-[var(--jx-text-3)] hover:text-[var(--jx-text)] shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ) : (
                  <span />
                )}
                {isCompact && (
                  <button
                    type="button"
                    onClick={() => setExpandedForNonce(focusKey)}
                    className="jx-ai-tap shrink-0 min-h-[36px] px-2 rounded-lg text-[12px] font-semibold text-[var(--jx-text)] hover:text-[var(--jx-accent)] whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                  >
                    Show chat
                  </button>
                )}
              </div>
            )}
            <div className="flex items-end gap-2">
              <textarea
                ref={localTextareaRef}
                rows={1}
                value={draft}
                disabled={inputLocked}
                maxLength={EDIT_LIMITS.maxRequestChars}
                onChange={(e) => onDraftChange(e.target.value)}
                onKeyDown={handleTextareaKeyDown}
                placeholder="Ask AI to edit your video"
                aria-label="Ask AI to edit your video"
                className="flex-1 min-w-0 min-h-[40px] max-h-[144px] resize-none bg-transparent border-0 py-2 text-[16px] text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] disabled:opacity-50 focus:outline-none leading-snug"
              />
              {isAiWorking ? (
                <button
                  type="button"
                  onClick={onCancelActive}
                  aria-label="Stop"
                  className="jx-ai-tap-send w-9 h-9 rounded-full bg-[var(--jx-ai-send-bg)] text-[var(--jx-ai-send-fg)] flex items-center justify-center shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                >
                  <Square className="w-3.5 h-3.5 fill-current" />
                </button>
              ) : (
                <button
                  type="button"
                  disabled={!canSend}
                  onClick={submitDraft}
                  aria-label="Send edit request"
                  className={`jx-ai-tap-send w-9 h-9 rounded-full bg-[var(--jx-ai-send-bg)] text-[var(--jx-ai-send-fg)] flex items-center justify-center shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                    canSend ? '' : 'opacity-40'
                  }`}
                >
                  <ArrowUp className="w-4 h-4" strokeWidth={2.25} />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </aside>
  );
}
