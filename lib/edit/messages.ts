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
