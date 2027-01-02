import type {
  LlmActivityErrorKind,
  LlmActivityEvent,
  LlmActivityPurpose,
} from '@/lib/engine/plan/types';
import { peekIdList, peekStringField } from './partialJsonPeek';

export const AI_ACTIVITY_THROTTLE_MS = 300;
export const AI_THINKING_MAX_CHARS = 6000;

export type AiActivityPhase =
  | 'idle'
  | 'connecting'
  | 'waiting'
  | 'reasoning'
  | 'writing'
  | 'checking'
  | 'retrying'
  | 'done';

export type AiActivityStage =
  | 'routing'
  | 'amending'
  | 'redoing'
  | 'revising'
  | 'checking'
  | 'repairing'
  | null;

export interface AiActivityState {
  runId: number;
  phase: AiActivityPhase;
  stage: AiActivityStage;
  purpose?: LlmActivityPurpose;
  model: string;
  attempt: number;
  thinking: string;
  thinkingTruncated: boolean;
  charsWritten: number;
  peekSummary: string;
  peekAdded: readonly string[];
  peekRemoved: readonly string[];
  retryReason: LlmActivityErrorKind | null;
  retryWaitMs: number;
  retryAtMs: number;
  callsDone: number;
  callsWithoutThinking: number;
  hasReceivedReasoning: boolean;
}

const EMPTY_LIST: readonly string[] = Object.freeze([]);

function makeInitialState(runId = 0, stage: AiActivityStage = null): AiActivityState {
  return {
    runId,
    phase: runId > 0 ? 'connecting' : 'idle',
    stage,
    purpose: undefined,
    model: '',
    attempt: 0,
    thinking: '',
    thinkingTruncated: false,
    charsWritten: 0,
    peekSummary: '',
    peekAdded: EMPTY_LIST,
    peekRemoved: EMPTY_LIST,
    retryReason: null,
    retryWaitMs: 0,
    retryAtMs: 0,
    callsDone: 0,
    callsWithoutThinking: 0,
    hasReceivedReasoning: false,
  };
}

function areStringArraysEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/**
 * Pure reducer for live AI Edit activity state.
 * Reasoning text is kept strictly in memory with a rolling tail cap.
 */
export function reduceAiActivity(
  state: AiActivityState,
  event: LlmActivityEvent,
  nowMs = 0
): AiActivityState {
  switch (event.kind) {
    case 'connecting':
      return {
        ...state,
        phase: 'connecting',
        purpose: event.purpose,
        model: event.model,
        attempt: event.attempt,
        charsWritten: 0,
        peekSummary: '',
        peekAdded: EMPTY_LIST,
        peekRemoved: EMPTY_LIST,
        retryReason: null,
        retryWaitMs: 0,
        retryAtMs: 0,
      };

    case 'waiting':
      return {
        ...state,
        phase: 'waiting',
        purpose: event.purpose ?? state.purpose,
        model: event.model || state.model,
        attempt: event.attempt,
        retryReason: null,
        retryWaitMs: 0,
        retryAtMs: 0,
      };

    case 'reasoning': {
      if (!event.delta) return state;
      const combined = state.thinking + event.delta;
      const truncated = combined.length > AI_THINKING_MAX_CHARS;
      const nextThinking = truncated
        ? combined.slice(combined.length - AI_THINKING_MAX_CHARS)
        : combined;
      return {
        ...state,
        phase: state.charsWritten > 0 ? state.phase : 'reasoning',
        thinking: nextThinking,
        thinkingTruncated: state.thinkingTruncated || truncated,
        hasReceivedReasoning: true,
        retryReason: null,
        retryWaitMs: 0,
        retryAtMs: 0,
      };
    }

    case 'writing': {
      const nextChars = Math.max(state.charsWritten, Math.max(0, Math.floor(event.chars)));
      let nextSummary = state.peekSummary;
      let nextAdded = state.peekAdded;
      let nextRemoved = state.peekRemoved;

      if (event.text) {
        const summary =
          peekStringField(event.text, 'understanding') ??
          peekStringField(event.text, 'summary') ??
          peekStringField(event.text, 'notes');
        if (summary) {
          nextSummary = summary;
        }
        const added = peekIdList(event.text, 'add');
        if (added.length > 0 && !areStringArraysEqual(added, state.peekAdded)) {
          nextAdded = added;
        }
        const removed = peekIdList(event.text, 'remove');
        if (removed.length > 0 && !areStringArraysEqual(removed, state.peekRemoved)) {
          nextRemoved = removed;
        }
      }

      return {
        ...state,
        phase: 'writing',
        charsWritten: nextChars,
        peekSummary: nextSummary,
        peekAdded: nextAdded,
        peekRemoved: nextRemoved,
        retryReason: null,
        retryWaitMs: 0,
        retryAtMs: 0,
      };
    }

    case 'retry':
      return {
        ...state,
        phase: 'retrying',
        attempt: event.attempt,
        retryReason: event.reason,
        retryWaitMs: Math.max(0, Math.round(event.waitMs)),
        retryAtMs: nowMs,
      };

    case 'done': {
      const nextCallsDone = state.callsDone + 1;
      const nextWithout = state.callsWithoutThinking + (event.hadReasoning ? 0 : 1);
      return {
        ...state,
        phase: event.ok ? 'checking' : state.phase,
        callsDone: nextCallsDone,
        callsWithoutThinking: nextWithout,
      };
    }
  }
}

let activeRunId = 0;
let nextRunCounter = 1;
let internalState: AiActivityState = makeInitialState(0, null);
let publishedState: AiActivityState = internalState;
let throttleTimer: ReturnType<typeof setTimeout> | null = null;
let hasPendingNotify = false;
const listeners = new Set<() => void>();

function clearThrottleTimer(): void {
  if (throttleTimer !== null) {
    clearTimeout(throttleTimer);
    throttleTimer = null;
  }
  hasPendingNotify = false;
}

function flushListeners(): void {
  publishedState = internalState;
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // UI subscribers must never break activity publishing.
    }
  }
}

function notifyNow(): void {
  clearThrottleTimer();
  flushListeners();
}

function startCooldown(): void {
  throttleTimer = setTimeout(() => {
    throttleTimer = null;
    if (hasPendingNotify) {
      hasPendingNotify = false;
      flushListeners();
      startCooldown();
    }
  }, AI_ACTIVITY_THROTTLE_MS);
}

function scheduleNotify(): void {
  if (throttleTimer === null) {
    flushListeners();
    startCooldown();
    return;
  }
  hasPendingNotify = true;
}

export function beginAiActivityRun(initialStage: AiActivityStage = null): number {
  clearThrottleTimer();
  const id = nextRunCounter;
  nextRunCounter += 1;
  activeRunId = id;
  internalState = makeInitialState(id, initialStage);
  notifyNow();
  return id;
}

export function endAiActivityRun(runId: number): void {
  if (runId === 0 || runId !== activeRunId) return;
  clearThrottleTimer();
  activeRunId = 0;
  internalState = makeInitialState(0, null);
  notifyNow();
}

export function setAiActivityStage(runId: number, stage: AiActivityStage): void {
  if (runId === 0 || runId !== activeRunId) return;
  if (internalState.stage === stage) return;
  internalState = {
    ...internalState,
    stage,
    ...(stage === 'checking' ? { phase: 'checking' as const } : {}),
  };
  notifyNow();
}

export function publishLlmActivity(event: LlmActivityEvent, nowMs = 0): void {
  if (activeRunId === 0) return;
  const next = reduceAiActivity(internalState, event, nowMs);
  if (next === internalState) return;
  internalState = next;
  if (event.kind === 'reasoning' || event.kind === 'writing') {
    scheduleNotify();
  } else {
    notifyNow();
  }
}

export function getAiActivity(): AiActivityState {
  return publishedState;
}

export function subscribeAiActivity(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function resetAiActivityForTests(): void {
  clearThrottleTimer();
  activeRunId = 0;
  nextRunCounter = 1;
  internalState = makeInitialState(0, null);
  publishedState = internalState;
}
