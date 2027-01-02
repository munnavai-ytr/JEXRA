import type { LlmErrorKind } from '@/lib/ai/types';
import type { AiActivityState } from '@/lib/edit/activity';
import { normalizeEditLocale, type EditLocale } from '@/lib/edit/messages';
import { humanizePeekedId } from '@/lib/edit/partialJsonPeek';

export interface StatusStepLike {
  label: string;
}

export interface PickStatusTextParams {
  phase: 'routing' | 'applying';
  statusDetail?: string;
  steps?: readonly StatusStepLike[];
  activeStepIndex?: number;
  completedSteps?: number;
  language?: string;
}

export interface PickLiveStatusParams {
  phase: 'routing' | 'applying';
  activity: AiActivityState;
  statusDetail?: string;
  steps?: readonly StatusStepLike[];
  activeStepIndex?: number;
  completedSteps?: number;
  retryNotice?: string | null;
  nowMs?: number;
  elapsedSec?: number;
  language?: string;
}

export interface LiveStatusResult {
  headline: string;
  detail: string | null;
  counters: string | null;
  noThinkingNote: string | null;
  canExpand: boolean;
}

interface StatusCopy {
  connecting: string;
  waiting: string;
  reasoning: string;
  writing: string;
  amending: string;
  redoing: string;
  revising: string;
  repairing: string;
  checking: string;
  addingPrefix: string;
  removingPrefix: string;
  noThinking: string;
  latestThinkingNote: string;
  charsUnit: string;
  attemptPrefix: string;
  showDetails: string;
  hideDetails: string;
  thinkingLabel: string;
  retryCause: (kind: LlmErrorKind) => string;
  retryInSec: (sec: number) => string;
}

const EN_COPY: StatusCopy = {
  connecting: 'Connecting to the model…',
  waiting: 'Waiting for the model…',
  reasoning: 'Thinking…',
  writing: 'Writing answer…',
  amending: 'Updating scene…',
  redoing: 'Rebuilding scene…',
  revising: 'Updating plan…',
  repairing: 'Fixing result…',
  checking: 'Checking result…',
  addingPrefix: 'Adding',
  removingPrefix: 'Removing',
  noThinking: 'This model does not share its thinking.',
  latestThinkingNote: 'Showing latest part of model thinking.',
  charsUnit: 'chars',
  attemptPrefix: 'Attempt',
  showDetails: 'Show details',
  hideDetails: 'Hide details',
  thinkingLabel: 'Model thinking',
  retryCause: (kind) => {
    switch (kind) {
      case 'overloaded':
        return 'Service overloaded — retrying';
      case 'rate':
        return 'Rate limit — retrying';
      case 'timeout':
        return 'Request timed out — retrying';
      case 'server':
        return 'Server error — retrying';
      case 'network':
        return 'Network error — retrying';
      case 'empty':
        return 'Empty response — retrying';
      default:
        return `Error (${kind}) — retrying`;
    }
  },
  retryInSec: (sec) => `in ${sec}s`,
};

const BN_COPY: StatusCopy = {
  connecting: 'মডেলের সাথে সংযোগ হচ্ছে…',
  waiting: 'মডেলের উত্তরের অপেক্ষায়…',
  reasoning: 'ভাবছে…',
  writing: 'উত্তর লিখছে…',
  amending: 'দৃশ্য আপডেট করছে…',
  redoing: 'দৃশ্য নতুন করে তৈরি করছে…',
  revising: 'প্ল্যান আপডেট করছে…',
  repairing: 'ফলাফল ঠিক করছে…',
  checking: 'ফলাফল যাচাই করছে…',
  addingPrefix: 'যোগ করছে',
  removingPrefix: 'সরাচ্ছে',
  noThinking: 'এই মডেল তার চিন্তাভাবনা শেয়ার করে না।',
  latestThinkingNote: 'মডেলের ভাবনার শেষ অংশ দেখানো হচ্ছে।',
  charsUnit: 'অক্ষর',
  attemptPrefix: 'চেষ্টা',
  showDetails: 'বিস্তারিত দেখুন',
  hideDetails: 'বিস্তারিত লুকান',
  thinkingLabel: 'মডেলের ভাবনা',
  retryCause: (kind) => {
    switch (kind) {
      case 'overloaded':
        return 'সার্ভিসে চাপ বেশি — আবার চেষ্টা হচ্ছে';
      case 'rate':
        return 'রেট লিমিট — আবার চেষ্টা হচ্ছে';
      case 'timeout':
        return 'সময় শেষ হয়েছে — আবার চেষ্টা হচ্ছে';
      case 'server':
        return 'সার্ভার ত্রুটি — আবার চেষ্টা হচ্ছে';
      case 'network':
        return 'নেটওয়ার্ক ত্রুটি — আবার চেষ্টা হচ্ছে';
      case 'empty':
        return 'ফাঁকা উত্তর — আবার চেষ্টা হচ্ছে';
      default:
        return `ত্রুটি (${kind}) — আবার চেষ্টা হচ্ছে`;
    }
  },
  retryInSec: (sec) => `(${sec} সে.)`,
};

export function getStatusCopy(language?: string): StatusCopy {
  const locale: EditLocale = normalizeEditLocale(language);
  return locale === 'bn' ? BN_COPY : EN_COPY;
}

export function pickBaseStatusText({
  phase,
  statusDetail,
  steps = [],
  activeStepIndex = -1,
  completedSteps = 0,
  language,
}: PickStatusTextParams): string {
  const copy = getStatusCopy(language);
  if (phase === 'routing') {
    return copy.connecting;
  }

  const detail = statusDetail?.trim();
  if (detail) {
    return detail;
  }

  if (steps.length > 0) {
    const rawIndex = activeStepIndex >= 0 ? activeStepIndex : completedSteps;
    const safeIndex = Math.max(0, Math.min(steps.length - 1, rawIndex));
    return steps[safeIndex]?.label ?? '';
  }

  return '';
}

export function pickStatusText(params: PickStatusTextParams): string {
  return pickBaseStatusText(params);
}

function formatObjectChanges(
  added: readonly string[],
  removed: readonly string[],
  copy: StatusCopy
): string | null {
  const parts: string[] = [];
  if (added.length > 0) {
    const names = added.slice(0, 3).map(humanizePeekedId).filter(Boolean);
    if (names.length > 0) {
      const suffix = added.length > 3 ? ` +${added.length - 3}` : '';
      parts.push(`${copy.addingPrefix}: ${names.join(', ')}${suffix}`);
    }
  }
  if (removed.length > 0) {
    const names = removed.slice(0, 3).map(humanizePeekedId).filter(Boolean);
    if (names.length > 0) {
      const suffix = removed.length > 3 ? ` +${removed.length - 3}` : '';
      parts.push(`${copy.removingPrefix}: ${names.join(', ')}${suffix}`);
    }
  }
  return parts.length > 0 ? parts.join(' · ') : null;
}

function shortenModelName(model: string): string {
  const clean = model.trim();
  if (!clean) return '';
  const slashIdx = clean.lastIndexOf('/');
  return slashIdx >= 0 ? clean.slice(slashIdx + 1) : clean;
}

/**
 * Computes strictly truthful status headline, detail, counters, and thinking notice
 * from real live activity events and step progress.
 */
export function pickLiveStatus({
  phase,
  activity,
  statusDetail,
  steps = [],
  activeStepIndex = -1,
  completedSteps = 0,
  retryNotice,
  nowMs = 0,
  elapsedSec = 0,
  language,
}: PickLiveStatusParams): LiveStatusResult {
  const copy = getStatusCopy(language);
  const stepFallback = pickBaseStatusText({
    phase,
    statusDetail,
    steps,
    activeStepIndex,
    completedSteps,
    language,
  });

  let headline = stepFallback || copy.connecting;

  if (activity.phase === 'retrying' && activity.retryReason) {
    const baseRetry = copy.retryCause(activity.retryReason);
    const remainingMs =
      activity.retryAtMs > 0 && activity.retryWaitMs > 0 && nowMs > 0
        ? activity.retryAtMs + activity.retryWaitMs - nowMs
        : 0;
    const remSec = remainingMs > 0 ? Math.ceil(remainingMs / 1000) : 0;
    headline = remSec > 0 ? `${baseRetry} ${copy.retryInSec(remSec)}` : baseRetry;
  } else if (retryNotice && retryNotice.trim()) {
    headline = retryNotice.trim();
  } else if (activity.runId > 0) {
    if (activity.phase === 'connecting') {
      headline = copy.connecting;
    } else if (activity.phase === 'waiting') {
      headline = copy.waiting;
    } else if (activity.phase === 'reasoning') {
      headline = copy.reasoning;
    } else if (activity.phase === 'writing') {
      if (activity.stage === 'repairing') headline = copy.repairing;
      else if (activity.stage === 'amending') headline = copy.amending;
      else if (activity.stage === 'redoing') headline = copy.redoing;
      else if (activity.stage === 'revising') headline = copy.revising;
      else headline = copy.writing;
    } else if (activity.phase === 'checking' || activity.stage === 'checking') {
      headline = copy.checking;
    } else if (activity.stage === 'repairing') {
      headline = copy.repairing;
    } else if (stepFallback) {
      headline = stepFallback;
    }
  }

  const objChanges = formatObjectChanges(activity.peekAdded, activity.peekRemoved, copy);
  const detail =
    objChanges ??
    (activity.peekSummary.trim() ? activity.peekSummary.trim() : null);

  const counterParts: string[] = [];
  if (elapsedSec > 0) {
    counterParts.push(`${elapsedSec}s`);
  }
  if (activity.charsWritten > 0) {
    counterParts.push(`${activity.charsWritten} ${copy.charsUnit}`);
  }
  if (activity.attempt > 1) {
    counterParts.push(`${copy.attemptPrefix} ${activity.attempt}`);
  }
  const shortModel = shortenModelName(activity.model);
  if (shortModel) {
    counterParts.push(shortModel);
  }
  const counters = counterParts.length > 0 ? counterParts.join(' · ') : null;

  const noThinkingNote =
    activity.callsDone > 0 && activity.callsWithoutThinking === activity.callsDone
      ? copy.noThinking
      : null;

  const canExpand =
    activity.thinking.length > 0 ||
    noThinkingNote !== null ||
    (phase === 'applying' && steps.length > 0) ||
    activity.charsWritten > 0;

  return {
    headline,
    detail,
    counters,
    noThinkingNote,
    canExpand,
  };
}
