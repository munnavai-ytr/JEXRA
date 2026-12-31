export type EditLocale = 'en' | 'bn';

export interface EditFallbackMessages {
  couldntUnderstand: string;
  emptyRequest: string;
  canceled: string;
  couldntDoThat: string;
  defaultClarifyQuestion: string;
}

const EN_MESSAGES: EditFallbackMessages = {
  couldntUnderstand:
    "I couldn't work out that change. Tell me which scene and what you want different, or pick the area on the video.",
  emptyRequest: 'Tell me what you would like to change first.',
  canceled: 'Cancelled.',
  couldntDoThat:
    "I can't make that change here yet. Tell me what else you want adjusted in this video.",
  defaultClarifyQuestion: 'Which change did you mean?',
};

const BN_MESSAGES: EditFallbackMessages = {
  couldntUnderstand:
    'এই পরিবর্তনটা ঠিক বুঝতে পারিনি। কোন দৃশ্য আর কী বদলাতে চান তা বলুন, অথবা ভিডিওতে জায়গাটি বেছে নিন।',
  emptyRequest: 'আগে বলুন আপনি কী পরিবর্তন করতে চান।',
  canceled: 'বাতিল করা হয়েছে।',
  couldntDoThat:
    'এই পরিবর্তনটা এখন এখানে করা যাবে না। ভিডিওর আর কী বদলাতে চান বলুন।',
  defaultClarifyQuestion: 'কোন পরিবর্তনটি করতে চান?',
};

export function normalizeEditLocale(language?: string | null): EditLocale {
  const clean = (language ?? '').trim().toLowerCase();
  if (!clean) return 'en';
  if (
    clean === 'bn' ||
    clean.startsWith('bn-') ||
    clean.startsWith('bn_') ||
    clean === 'bengali' ||
    clean === 'bangla'
  ) {
    return 'bn';
  }
  return 'en';
}

export function getEditMessages(language?: string | null): EditFallbackMessages {
  return normalizeEditLocale(language) === 'bn' ? BN_MESSAGES : EN_MESSAGES;
}

export interface AmendSceneMessageInput {
  sceneNumber: number;
  addedCount?: number;
  removedCount?: number;
  updatedCount?: number;
  notes?: string;
  unchanged?: boolean;
  reason?: string;
  language?: string | null;
}

function cleanPlainNote(note?: string): string {
  if (!note) return '';
  return note
    .replace(/\s+/g, ' ')
    .replace(/[<>]/g, '')
    .trim()
    .slice(0, 120);
}

/**
 * Pure helper formatting what happened in one amended scene (never uses "tool", "Editor", or "unsupported").
 */
export function formatAmendSceneMessage(input: AmendSceneMessageInput): string {
  const locale = normalizeEditLocale(input.language);
  const num = Math.max(1, Math.trunc(input.sceneNumber));

  if (input.unchanged) {
    return formatAmendUnchangedMessage(num, input.language, input.reason);
  }

  const added = Math.max(0, Math.trunc(input.addedCount ?? 0));
  const removed = Math.max(0, Math.trunc(input.removedCount ?? 0));
  const updated = Math.max(0, Math.trunc(input.updatedCount ?? 0));
  const note = cleanPlainNote(input.notes);

  if (locale === 'bn') {
    const parts: string[] = [];
    if (added > 0) parts.push(`${added}টি অবজেক্ট যোগ হয়েছে`);
    if (removed > 0) parts.push(`${removed}টি অবজেক্ট সরানো হয়েছে`);
    if (updated > 0) parts.push(`${updated}টি অবজেক্ট বদলানো হয়েছে`);
    if (parts.length === 0) {
      return `দৃশ্য ${num} আপডেট হয়েছে${note ? ` (${note})` : ''}।`;
    }
    return `দৃশ্য ${num}: ${parts.join(', ')}${note ? ` (${note})` : ''}।`;
  }

  const parts: string[] = [];
  if (added > 0) parts.push(`added ${added} object${added === 1 ? '' : 's'}`);
  if (removed > 0) parts.push(`removed ${removed} object${removed === 1 ? '' : 's'}`);
  if (updated > 0) parts.push(`updated ${updated} object${updated === 1 ? '' : 's'}`);
  if (parts.length === 0) {
    return `Scene ${num}: updated${note ? ` (${note})` : ''}.`;
  }
  return `Scene ${num}: ${parts.join(', ')}${note ? ` (${note})` : ''}.`;
}

/**
 * Pure helper returning a clear, helpful message when an amend could not be applied safely.
 */
export function formatAmendUnchangedMessage(
  sceneNumber: number,
  language?: string | null,
  reason?: string
): string {
  const locale = normalizeEditLocale(language);
  const num = Math.max(1, Math.trunc(sceneNumber));
  const cleanReason = cleanPlainNote(reason);

  if (cleanReason && cleanReason.toLowerCase().includes('already full')) {
    return locale === 'bn'
      ? `দৃশ্য ${num} ইতিমধ্যেই ভরে গেছে, তাই কিছুই বদলানো হয়নি।`
      : `Scene ${num} is already full, so nothing was changed.`;
  }

  if (locale === 'bn') {
    return `দৃশ্য ${num}-এ এই পরিবর্তনটি নিরাপদে করা যায়নি, তাই কিছুই বদলানো হয়নি। আরেকটু স্পষ্ট করে বলুন, যেমন: ড্রোনের বাম পাশে একটি বড় সবুজ গাছ।`;
  }

  return `I couldn't change scene ${num} safely, so nothing was changed. Try describing it, for example: a big green tree on the left side of the drone.`;
}

export function formatAmendBatchSummary(
  messages: readonly string[],
  changedCount: number,
  unchangedCount: number,
  language?: string | null
): { status: 'applied' | 'partly_applied' | 'not_applied'; text: string } {
  const locale = normalizeEditLocale(language);
  const joined = messages.filter(Boolean).join(' ');

  if (changedCount === 0 && unchangedCount > 0) {
    return {
      status: 'not_applied',
      text:
        joined ||
        (locale === 'bn'
          ? 'কোনো পরিবর্তন নিরাপদে করা যায়নি, তাই কিছুই বদলানো হয়নি।'
          : 'Nothing could be changed safely, so your video is unchanged.'),
    };
  }

  if (changedCount > 0 && unchangedCount > 0) {
    return {
      status: 'partly_applied',
      text:
        joined ||
        (locale === 'bn'
          ? `${changedCount}টি দৃশ্য বদলানো হয়েছে, ${unchangedCount}টি দৃশ্য আগের মতোই আছে।`
          : `Changed ${changedCount} scene${changedCount === 1 ? '' : 's'}; ${unchangedCount} unchanged.`),
    };
  }

  return {
    status: 'applied',
    text: joined,
  };
}

