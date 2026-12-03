export type SupportedLabelLang = 'bn' | 'hi' | 'ar' | 'en';

export interface EngineLabels {
  keyPoint: string;
  keyIdea: string;
  untitledVideo: string;
  basicVideo: string;
  overview: string;
  startHere: string;
  startNow: string;
  startToday: string;
  takeAction: string;
  stepWord: string;
  clearStep: string;
  clearInsight: string;
  focusCoreMessage: string;
  keepFramesClear: string;
  publishConfidence: string;
  whyPrefix: (phrase: string) => string;
  actionPrefixPhrase: (phrase: string) => string;
  before: string;
  after: string;
  oldApproach: string;
  betterApproach: string;
  optionA: string;
  optionB: string;
  vs: string;
  keyMetric: string;
  itemWord: string;
  start: string;
  target: string;
  milestone: string;
  now: string;
  begin: string;
  next: string;
  build: string;
  goal: string;
  launch: string;
  input: string;
  process: string;
  result: string;
  output: string;
  highlight: string;
  visualClarity: string;
  greatIdeasStartSimple: string;
  progress: string;
  metric: string;
  value: string;
  speed: string;
  faster2x: string;
  clarity: string;
  clearIdea: string;
  visualProof: string;
  strongEnding: string;
  planIt: string;
  designIt: string;
  publish: string;
  manualApproach: string;
  guidedWorkflow: string;
  day1: string;
  week2: string;
  month1: string;
  iterate: string;
  scale: string;
  fast: string;
  clear: string;
  visual: string;
  faster: string;
  retention: string;
  actionWord: string;
  creatorHandle: string;
  continueBtn: string;
  readyToPreview: string;
  justNow: string;
  updated: string;
  ready: string;
  active: string;
  more: string;
  details: string;
  settings: string;
  interactivePreview: string;
  getStarted: string;
  typeHere: string;
  enableFeature: string;
  home: string;
  videos: string;
  about: string;
  yourChannel: string;
  customize: string;
  weakThumbnail: string;
  strongThumbnail: string;
  channelName: string;
  profilePhoto: string;
  description: string;
  newMilestone: string;
  setupComplete: string;
  howToStart: string;
  pickClearTopic: string;
  channelDetails: string;
  nameChannel: string;
  saveContinue: string;
  uploading: string;
  channelArt: string;
  cleanReadable: string;
  workspace: string;
}

export const LABEL_STRINGS: Record<SupportedLabelLang, EngineLabels> = {
  en: {
    keyPoint: 'Key Point',
    keyIdea: 'Key Idea',
    untitledVideo: 'Untitled Video',
    basicVideo: 'Basic Video',
    overview: 'OVERVIEW',
    startHere: 'START HERE',
    startNow: 'Start Now',
    startToday: 'Start Today',
    takeAction: 'Take Action',
    stepWord: 'Step',
    clearStep: 'Clear action step',
    clearInsight: 'Clear key insight',
    focusCoreMessage: 'Focus on your core message',
    keepFramesClear: 'Keep every frame clean and clear',
    publishConfidence: 'Publish with confidence',
    whyPrefix: (phrase) => `Why ${phrase} matters`,
    actionPrefixPhrase: (phrase) => `Put ${phrase} into action`,
    before: 'Before',
    after: 'After',
    oldApproach: 'Old approach',
    betterApproach: 'Better approach',
    optionA: 'Option A',
    optionB: 'Option B',
    vs: 'VS',
    keyMetric: 'KEY METRIC',
    itemWord: 'Item',
    start: 'Start',
    target: 'Target',
    milestone: 'Milestone',
    now: 'Now',
    begin: 'Begin',
    next: 'Next',
    build: 'Build',
    goal: 'Goal',
    launch: 'Launch',
    input: 'Input',
    process: 'Process',
    result: 'Result',
    output: 'Output',
    highlight: 'HIGHLIGHT',
    visualClarity: 'Visual clarity',
    greatIdeasStartSimple: 'Great ideas start simple.',
    progress: 'Progress',
    metric: 'Metric',
    value: 'Value',
    speed: 'Speed',
    faster2x: '2x Faster',
    clarity: 'Clarity',
    clearIdea: 'Clear idea',
    visualProof: 'Visual proof',
    strongEnding: 'Strong ending',
    planIt: 'Plan it',
    designIt: 'Design it',
    publish: 'Publish',
    manualApproach: 'Manual approach',
    guidedWorkflow: 'Guided workflow',
    day1: 'Day 1',
    week2: 'Week 2',
    month1: 'Month 1',
    iterate: 'Iterate',
    scale: 'Scale',
    fast: 'Fast',
    clear: 'Clear',
    visual: 'Visual',
    faster: 'Faster',
    retention: 'Retention',
    actionWord: 'Action',
    creatorHandle: '@creator',
    continueBtn: 'Continue',
    readyToPreview: 'Ready to preview',
    justNow: 'Just now',
    updated: 'Updated',
    ready: 'Ready',
    active: 'Active',
    more: 'More',
    details: 'Details',
    settings: 'Settings',
    interactivePreview: 'Interactive preview',
    getStarted: 'Get Started',
    typeHere: 'Type here',
    enableFeature: 'Enable feature',
    home: 'Home',
    videos: 'Videos',
    about: 'About',
    yourChannel: 'Your Channel',
    customize: 'Customize',
    weakThumbnail: 'Before Change',
    strongThumbnail: 'After Change',
    channelName: 'Title',
    profilePhoto: 'Cover Image',
    description: 'Summary',
    newMilestone: 'New Update',
    setupComplete: 'Setup ready',
    howToStart: 'How do I start?',
    pickClearTopic: 'Pick one clear topic!',
    channelDetails: 'Details',
    nameChannel: 'Enter name',
    saveContinue: 'Save & Continue',
    uploading: 'Processing',
    channelArt: 'Showcase',
    cleanReadable: 'Clean · Clear · Focused',
    workspace: 'Workspace',
  },
  bn: {
    keyPoint: 'মূল পয়েন্ট',
    keyIdea: 'মূল ধারণা',
    untitledVideo: 'শিরোনামহীন ভিডিও',
    basicVideo: 'সাধারণ ভিডিও',
    overview: 'সারসংক্ষেপ',
    startHere: 'এখান থেকে শুরু',
    startNow: 'এখনই শুরু করুন',
    startToday: 'আজই শুরু করুন',
    takeAction: 'পদক্ষেপ নিন',
    stepWord: 'ধাপ',
    clearStep: 'স্পষ্ট কার্যকর ধাপ',
    clearInsight: 'স্পষ্ট মূল তথ্য',
    focusCoreMessage: 'মূল বার্তায় মনোযোগ দিন',
    keepFramesClear: 'প্রতিটি দৃশ্য পরিষ্কার রাখুন',
    publishConfidence: 'আত্মবিশ্বাসের সাথে প্রকাশ করুন',
    whyPrefix: (phrase) => `কেন ${phrase} গুরুত্বপূর্ণ`,
    actionPrefixPhrase: (phrase) => `কিভাবে ${phrase} প্রয়োগ করবেন`,
    before: 'আগে',
    after: 'পরে',
    oldApproach: 'পুরনো পদ্ধতি',
    betterApproach: 'উন্নত পদ্ধতি',
    optionA: 'বিকল্প ক',
    optionB: 'বিকল্প খ',
    vs: 'বনাম',
    keyMetric: 'মূল সূচক',
    itemWord: 'বিষয়',
    start: 'শুরু',
    target: 'লক্ষ্য',
    milestone: 'মাইলফলক',
    now: 'এখন',
    begin: 'শুরু',
    next: 'পরবর্তী',
    build: 'তৈরি',
    goal: 'লক্ষ্য',
    launch: 'প্রকাশ',
    input: 'ইনপুট',
    process: 'প্রক্রিয়া',
    result: 'ফলাফল',
    output: 'ফলাফল',
    highlight: 'গুরুত্বপূর্ণ',
    visualClarity: 'দৃশ্যমান স্পষ্টতা',
    greatIdeasStartSimple: 'বড় ধারণা সহজভাবে শুরু হয়।',
    progress: 'অগ্রগতি',
    metric: 'মানদণ্ড',
    value: 'মান',
    speed: 'গতি',
    faster2x: '২ গুণ দ্রুত',
    clarity: 'স্পষ্টতা',
    clearIdea: 'স্পষ্ট ধারণা',
    visualProof: 'দৃশ্যমান প্রমাণ',
    strongEnding: 'দৃঢ় সমাপ্তি',
    planIt: 'পরিকল্পনা',
    designIt: 'নকশা',
    publish: 'প্রকাশ',
    manualApproach: 'সাধারণ পদ্ধতি',
    guidedWorkflow: 'সঠিক কর্মপ্রবাহ',
    day1: 'দিন ১',
    week2: 'সপ্তাহ ২',
    month1: 'মাস ১',
    iterate: 'উন্নয়ন',
    scale: 'বিস্তার',
    fast: 'দ্রুত',
    clear: 'স্পষ্ট',
    visual: 'ভিজ্যুয়াল',
    faster: 'আরও দ্রুত',
    retention: 'ধারাবাহিকতা',
    actionWord: 'কাজ',
    creatorHandle: '@নির্মাতা',
    continueBtn: 'এগিয়ে যান',
    readyToPreview: 'প্রিভিউয়ের জন্য প্রস্তুত',
    justNow: 'এইমাত্র',
    updated: 'আপডেট হয়েছে',
    ready: 'প্রস্তুত',
    active: 'সক্রিয়',
    more: 'আরও',
    details: 'বিস্তারিত',
    settings: 'সেটিংস',
    interactivePreview: 'ইন্টারেক্টিভ প্রিভিউ',
    getStarted: 'শুরু করুন',
    typeHere: 'এখানে লিখুন',
    enableFeature: 'সুবিধা চালু করুন',
    home: 'হোম',
    videos: 'ভিডিও',
    about: 'পরিচিতি',
    yourChannel: 'আপনার প্রোফাইল',
    customize: 'সাজান',
    weakThumbnail: 'আগের অবস্থা',
    strongThumbnail: 'উন্নত অবস্থা',
    channelName: 'শিরোনাম',
    profilePhoto: 'প্রচ্ছদ ছবি',
    description: 'বিবরণ',
    newMilestone: 'নতুন অর্জন',
    setupComplete: 'প্রস্তুতি সম্পন্ন',
    howToStart: 'কিভাবে শুরু করব?',
    pickClearTopic: 'একটি স্পষ্ট বিষয় বেছে নিন!',
    channelDetails: 'তথ্যাদি',
    nameChannel: 'নাম লিখুন',
    saveContinue: 'সংরক্ষণ করুন',
    uploading: 'প্রক্রিয়াকরণ',
    channelArt: 'প্রদর্শনী',
    cleanReadable: 'পরিচ্ছন্ন · স্পষ্ট · কার্যকর',
    workspace: 'ওয়ার্কস্পেস',
  },
  hi: {
    keyPoint: 'मुख्य बिंदु',
    keyIdea: 'मुख्य विचार',
    untitledVideo: 'शीर्षकহীন वीडियो',
    basicVideo: 'सरल वीडियो',
    overview: 'सारांश',
    startHere: 'यहाँ से शुरू करें',
    startNow: 'अभी शुरू करें',
    startToday: 'आज ही शुरू करें',
    takeAction: 'कदम उठाएं',
    stepWord: 'चरण',
    clearStep: 'स्पष्ट अगला कदम',
    clearInsight: 'मुख्य जानकारी',
    focusCoreMessage: 'मुख्य संदेश पर ध्यान दें',
    keepFramesClear: 'हर फ्रेम को स्पष्ट रखें',
    publishConfidence: 'विश्वास के साथ साझा करें',
    whyPrefix: (phrase) => `${phrase} क्यों महत्वपूर्ण है`,
    actionPrefixPhrase: (phrase) => `${phrase} को अपनाएं`,
    before: 'पहले',
    after: 'बाद में',
    oldApproach: 'पुराना तरीका',
    betterApproach: 'बेहतर तरीका',
    optionA: 'विकल्प अ',
    optionB: 'विकल्प ब',
    vs: 'बनाम',
    keyMetric: 'मुख्य आँकड़ा',
    itemWord: 'बिंदु',
    start: 'शुरुआत',
    target: 'लक्ष्य',
    milestone: 'मील का पत्थर',
    now: 'अभी',
    begin: 'प्रारंभ',
    next: 'अगला',
    build: 'निर्माण',
    goal: 'लक्ष्य',
    launch: 'शुरू',
    input: 'इनपुट',
    process: 'प्रक्रिया',
    result: 'परिणाम',
    output: 'आउटपुट',
    highlight: 'विशेष',
    visualClarity: 'स्पष्ट दृश्य',
    greatIdeasStartSimple: 'बेहतरीन विचार सरलता से शुरू होते हैं।',
    progress: 'प्रगति',
    metric: 'मापदंड',
    value: 'मान',
    speed: 'गति',
    faster2x: '2x तेज़',
    clarity: 'स्पष्टता',
    clearIdea: 'स्पष्ट विचार',
    visualProof: 'दृश्य प्रमाण',
    strongEnding: 'प्रभावी अंत',
    planIt: 'योजना',
    designIt: 'डिज़ाइन',
    publish: 'प्रकाशन',
    manualApproach: 'सामान्य तरीका',
    guidedWorkflow: 'सही प्रक्रिया',
    day1: 'दिन 1',
    week2: 'सप्ताह 2',
    month1: 'माह 1',
    iterate: 'सुधार',
    scale: 'विस्तार',
    fast: 'तेज़',
    clear: 'स्पष्ट',
    visual: 'दृश्य',
    faster: 'अधिक तेज़',
    retention: 'निरंतरता',
    actionWord: 'कार्य',
    creatorHandle: '@क्रिएटर',
    continueBtn: 'आगे बढ़ें',
    readyToPreview: 'प्रीव्यू के लिए तैयार',
    justNow: 'अभी',
    updated: 'अपडेट किया गया',
    ready: 'तैयार',
    active: 'सक्रिय',
    more: 'अधिक',
    details: 'विवरण',
    settings: 'सेटिंग्स',
    interactivePreview: 'इंटरैक्टिव प्रीव्यू',
    getStarted: 'शुरू करें',
    typeHere: 'यहाँ लिखें',
    enableFeature: 'सुविधा चालू करें',
    home: 'होम',
    videos: 'वीडियो',
    about: 'परिचय',
    yourChannel: 'आपका प्रोफ़ाइल',
    customize: 'सजाएँ',
    weakThumbnail: 'पहले',
    strongThumbnail: 'सुधार के बाद',
    channelName: 'शीर्षक',
    profilePhoto: 'कवर चित्र',
    description: 'विवरण',
    newMilestone: 'नया अपडेट',
    setupComplete: 'सेटअप तैयार',
    howToStart: 'शुरुआत कैसे करें?',
    pickClearTopic: 'एक स्पष्ट विषय चुनें!',
    channelDetails: 'विवरण',
    nameChannel: 'नाम लिखें',
    saveContinue: 'सहेजें और आगे बढ़ें',
    uploading: 'प्रक्रिया जारी',
    channelArt: 'प्रदर्शनी',
    cleanReadable: 'स्पष्ट · सरल · प्रभावी',
    workspace: 'कार्यक्षेत्र',
  },
  ar: {
    keyPoint: 'نقطة رئيسية',
    keyIdea: 'فكرة أساسية',
    untitledVideo: 'فيديو بدون عنوان',
    basicVideo: 'فيديو بسيط',
    overview: 'نظرة عامة',
    startHere: 'ابدأ هنا',
    startNow: 'ابدأ الآن',
    startToday: 'ابدأ اليوم',
    takeAction: 'اتخذ خطوة',
    stepWord: 'خطوة',
    clearStep: 'خطوة عملية واضحة',
    clearInsight: 'فكرة واضحة ومباشرة',
    focusCoreMessage: 'ركّز على رسالتك الأساسية',
    keepFramesClear: 'حافظ على وضوح كل مشهد',
    publishConfidence: 'انشر بثقة',
    whyPrefix: (phrase) => `لماذا ${phrase} مهم`,
    actionPrefixPhrase: (phrase) => `طبّق ${phrase} الآن`,
    before: 'قبل',
    after: 'بعد',
    oldApproach: 'الطريقة القديمة',
    betterApproach: 'الطريقة الأفضل',
    optionA: 'الخيار أ',
    optionB: 'الخيار ب',
    vs: 'مقابل',
    keyMetric: 'مؤشر رئيسي',
    itemWord: 'عنصر',
    start: 'البداية',
    target: 'الهدف',
    milestone: 'إنجاز',
    now: 'الآن',
    begin: 'ابدأ',
    next: 'التالي',
    build: 'ابنِ',
    goal: 'الهدف',
    launch: 'انطلق',
    input: 'المدخلات',
    process: 'المعالجة',
    result: 'النتيجة',
    output: 'المخرجات',
    highlight: 'أبرز نقطة',
    visualClarity: 'وضوح بصري',
    greatIdeasStartSimple: 'الأفكار الكبيرة تبدأ ببساطة.',
    progress: 'التقدم',
    metric: 'المقياس',
    value: 'القيمة',
    speed: 'السرعة',
    faster2x: 'أسرع بمرتين',
    clarity: 'الوضوح',
    clearIdea: 'فكرة واضحة',
    visualProof: 'دليل بصري',
    strongEnding: 'خاتمة قوية',
    planIt: 'خطّط',
    designIt: 'صمّم',
    publish: 'انشر',
    manualApproach: 'أسلوب تقليدي',
    guidedWorkflow: 'مسار منظّم',
    day1: 'اليوم 1',
    week2: 'الأسبوع 2',
    month1: 'الشهر 1',
    iterate: 'طوّر',
    scale: 'توسّع',
    fast: 'سريع',
    clear: 'واضح',
    visual: 'بصري',
    faster: 'أسرع',
    retention: 'الاستمرارية',
    actionWord: 'إجراء',
    creatorHandle: '@صانع_المحتوى',
    continueBtn: 'متابعة',
    readyToPreview: 'جاهز للمعاينة',
    justNow: 'الآن',
    updated: 'محدّث',
    ready: 'جاهز',
    active: 'نشط',
    more: 'المزيد',
    details: 'التفاصيل',
    settings: 'الإعدادات',
    interactivePreview: 'معاينة تفاعلية',
    getStarted: 'ابدأ الآن',
    typeHere: 'اكتب هنا',
    enableFeature: 'تفعيل الميزة',
    home: 'الرئيسية',
    videos: 'الفيديوهات',
    about: 'حول',
    yourChannel: 'ملفك الشخصي',
    customize: 'تخصيص',
    weakThumbnail: 'قبل التحسين',
    strongThumbnail: 'بعد التحسين',
    channelName: 'العنوان',
    profilePhoto: 'الصورة الرئيسية',
    description: 'الوصف',
    newMilestone: 'إنجاز جديد',
    setupComplete: 'اكتمل الإعداد',
    howToStart: 'كيف أبدأ؟',
    pickClearTopic: 'اختر موضوعاً واضحاً!',
    channelDetails: 'التفاصيل',
    nameChannel: 'أدخل الاسم',
    saveContinue: 'حفظ ومتابعة',
    uploading: 'جارٍ المعالجة',
    channelArt: 'العرض',
    cleanReadable: 'واضح · بسيط · منظّم',
    workspace: 'مساحة العمل',
  },
};

export function normalizeLabelLang(lang?: string | null): SupportedLabelLang {
  const clean = (lang || '').trim().toLowerCase();
  if (clean.startsWith('bn')) return 'bn';
  if (clean.startsWith('hi')) return 'hi';
  if (clean.startsWith('ar')) return 'ar';
  return 'en';
}

export function getLabels(lang?: string | null): EngineLabels {
  return LABEL_STRINGS[normalizeLabelLang(lang)];
}

/**
 * Exact placeholder / canned-filler strings that must never be left in real generated scenes
 * when they originated as fallback scaffolding.
 */
export const ALL_KNOWN_PLACEHOLDER_LABELS: Set<string> = new Set([
  'key point',
  'key idea',
  'untitled video',
  'basic video',
  'clear visual step',
  'clear action step',
  'clear key insight',
  'old approach',
  'better approach',
  'manual approach',
  'guided workflow',
  'option a',
  'option b',
  'visual clarity',
  'great ideas start simple.',
  'focus on what matters.',
  'focus on your core message',
  'keep every frame clean and clear',
  'publish with confidence',
  'interactive preview',
  'ready to preview',
  'type here...',
  'name your channel',
  'create channel',
  'channel details',
  'channel setup complete',
  'how to stand out fast',
  'high-ctr thumbnail',
  'weak thumbnail',
  'how do i start?',
  'pick one clear topic!',
  'your channel',
  // Localized generic key point/untitled strings when left as empty filler
  'মূল পয়েন্ট',
  'মূল ধারণা',
  'শিরোনামহীন ভিডিও',
  'मुख्य बिंदु',
  'मुख्य विचार',
  'शीर्षकहीन वीडियो',
  'نقطة رئيسية',
  'فكرة أساسية',
  'فيديو بدون عنوان',
]);

const GENERIC_NUMBERED_RE =
  /^(key point|key takeaway|step|item|action|option|মূল পয়েন্ট|মূল পয়েন্ট|ধাপ|বিষয়|বিষয়|मुख्य बिंदु|चरण|نقطة رئيسية|خطوة)\s*#?\d+$/i;

export function isPlaceholderText(raw: string): boolean {
  const clean = raw
    .normalize('NFC')
    .replace(/\u09AF\u09BC/g, '\u09DF')
    .replace(/\*\*/g, '')
    .trim()
    .toLowerCase();
  if (!clean) return true;
  if (ALL_KNOWN_PLACEHOLDER_LABELS.has(clean)) return true;
  if (GENERIC_NUMBERED_RE.test(clean)) return true;
  if (/^wrap up\s+/i.test(clean) || /^key takeaway\s+\d+/i.test(clean)) return true;
  return false;
}
