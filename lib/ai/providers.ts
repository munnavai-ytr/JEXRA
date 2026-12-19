// URLs verified Dec 2026; the in-app Test is the source of truth; users can edit the base URL under Advanced.

import type { ProviderDef } from './types.ts';

export const POPULAR_PROVIDER_IDS: readonly string[] = [
  'gemini',
  'openai',
  'anthropic',
  'openrouter',
  'groq',
  'deepseek',
];

export const PROVIDERS: readonly ProviderDef[] = [
  {
    id: 'gemini',
    name: 'Google Gemini',
    short: 'G',
    color: '#4285F4',
    aliases: [
      'google',
      'ai studio',
      'aistudio',
      'gemini',
      'bard',
      'গুগল',
      'জেমিনি',
    ],
    protocol: 'openai',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    modelsPath: '/models',
    keyUrl: 'https://aistudio.google.com/apikey',
    keyPrefixes: ['AIza'],
    keySteps: [
      {
        en: 'Open Google AI Studio and sign in with Google.',
        bn: 'Google AI Studio খুলুন এবং Google দিয়ে সাইন ইন করুন।',
      },
      {
        en: 'Tap "Get API key" → "Create API key".',
        bn: '"Get API key" → "Create API key" এ ট্যাপ করুন।',
      },
      {
        en: 'Copy the key (starts with AIza) and paste it here.',
        bn: 'Key টি কপি করুন (AIza দিয়ে শুরু হয়) এবং এখানে পেস্ট করুন।',
      },
    ],
    freeTier: 'yes',
    browserDirect: 'likely',
    recommended: [
      /gemini-.*flash(?!.*(lite|image|tts))/i,
      /gemini-.*flash-lite/i,
      /gemini-.*pro/i,
    ],
    notes: {
      en: 'Fast, generous free tier for stories',
      bn: 'দ্রুত এবং গল্পের জন্য ভালো ফ্রি প্ল্যান আছে',
    },
    dashboardUrl: 'https://aistudio.google.com/usage',
  },
  {
    id: 'openai',
    name: 'OpenAI (ChatGPT)',
    short: 'OA',
    color: '#10A37F',
    aliases: [
      'openai',
      'chatgpt',
      'gpt',
      'gpt-4',
      'gpt4',
      'gpt-5',
      'gpt5',
      'চ্যাটজিপিটি',
      'ওপেনএআই',
    ],
    protocol: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    modelsPath: '/models',
    keyUrl: 'https://platform.openai.com/api-keys',
    keyPrefixes: ['sk-'],
    keySteps: [
      {
        en: 'Sign in to platform.openai.com (separate from ChatGPT Plus).',
        bn: 'platform.openai.com এ সাইন ইন করুন (ChatGPT Plus থেকে আলাদা)।',
      },
      {
        en: 'Add billing credit if needed, then go to API keys.',
        bn: 'প্রয়োজনে ক্রেডিট যোগ করুন, তারপর API keys পেজে যান।',
      },
      {
        en: 'Create a new secret key and paste it here.',
        bn: 'নতুন secret key তৈরি করে এখানে পেস্ট করুন।',
      },
    ],
    freeTier: 'no',
    browserDirect: 'likely',
    recommended: [/^gpt-4\.1-mini/i, /^gpt-4o-mini/i, /^gpt-4\.1$/i, /^gpt-4o$/i],
    notes: {
      en: 'Paid API credit required',
      bn: 'পেইড API ক্রেডিট প্রয়োজন',
    },
    dashboardUrl: 'https://platform.openai.com/usage',
  },
  {
    id: 'anthropic',
    name: 'Anthropic (Claude)',
    short: 'C',
    color: '#D97757',
    aliases: ['anthropic', 'claude', 'sonnet', 'haiku', 'opus', 'ক্লড'],
    protocol: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    modelsPath: '/models',
    keyUrl: 'https://console.anthropic.com/settings/keys',
    keyPrefixes: ['sk-ant-'],
    keySteps: [
      {
        en: 'Open console.anthropic.com and sign in.',
        bn: 'console.anthropic.com খুলুন এবং সাইন ইন করুন।',
      },
      {
        en: 'Go to Settings → API Keys and click "Create Key".',
        bn: 'Settings → API Keys এ গিয়ে "Create Key" চাপুন।',
      },
      {
        en: 'Copy the key (starts with sk-ant-) and paste it here.',
        bn: 'Key টি কপি করুন (sk-ant- দিয়ে শুরু) এবং এখানে পেস্ট করুন।',
      },
    ],
    freeTier: 'no',
    browserDirect: 'yes',
    recommended: [/sonnet/i, /haiku/i],
    notes: {
      en: 'Great natural storytelling (paid API)',
      bn: 'স্বাভাবিক গল্প লেখায় দারুণ (পেইড API)',
    },
    dashboardUrl: 'https://console.anthropic.com/settings/usage',
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    short: 'OR',
    color: '#6366F1',
    aliases: ['openrouter', 'open router', 'or', 'free', 'ওপেনরাউটার'],
    protocol: 'openai',
    baseUrl: 'https://openrouter.ai/api/v1',
    modelsPath: '/models',
    keyUrl: 'https://openrouter.ai/keys',
    keyPrefixes: ['sk-or-'],
    keySteps: [
      {
        en: 'Open openrouter.ai and sign in.',
        bn: 'openrouter.ai খুলুন এবং সাইন ইন করুন।',
      },
      {
        en: 'Go to Keys → "Create Key".',
        bn: 'Keys → "Create Key" এ যান।',
      },
      {
        en: 'Copy the key (sk-or-...) and paste it here.',
        bn: 'Key টি কপি করুন (sk-or-...) এবং এখানে পেস্ট করুন।',
      },
    ],
    freeTier: 'some',
    browserDirect: 'yes',
    recommended: [/:free$/i, /google\/gemini-.*flash/i, /openai\/gpt-4o-mini/i],
    notes: {
      en: 'One key for hundreds of models & free options',
      bn: 'এক key তেই শত শত মডেল ও ফ্রি অপশন',
    },
    dashboardUrl: 'https://openrouter.ai/activity',
  },
  {
    id: 'groq',
    name: 'Groq',
    short: 'Gq',
    color: '#F55036',
    aliases: ['groq', 'llama', 'lpu', 'fast', 'গ্রোক'],
    protocol: 'openai',
    baseUrl: 'https://api.groq.com/openai/v1',
    modelsPath: '/models',
    keyUrl: 'https://console.groq.com/keys',
    keyPrefixes: ['gsk_'],
    keySteps: [
      {
        en: 'Open console.groq.com and sign in.',
        bn: 'console.groq.com খুলুন এবং সাইন ইন করুন।',
      },
      {
        en: 'Go to API Keys → "Create API Key".',
        bn: 'API Keys → "Create API Key" এ যান।',
      },
      {
        en: 'Copy the key (starts with gsk_) and paste it here.',
        bn: 'Key টি কপি করুন (gsk_ দিয়ে শুরু) এবং এখানে পেস্ট করুন।',
      },
    ],
    freeTier: 'yes',
    browserDirect: 'likely',
    recommended: [/llama-3\.3-70b/i, /llama-3\.1-8b/i],
    notes: {
      en: 'Ultra-fast free tier with Llama models',
      bn: 'Llama মডেলসহ খুব দ্রুত ফ্রি প্ল্যান',
    },
    dashboardUrl: 'https://console.groq.com/dashboard/usage',
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    short: 'DS',
    color: '#4D6BFE',
    aliases: ['deepseek', 'deep seek', 'r1', 'ডিপসিক'],
    protocol: 'openai',
    baseUrl: 'https://api.deepseek.com/v1',
    modelsPath: '/models',
    keyUrl: 'https://platform.deepseek.com/api_keys',
    keyPrefixes: ['sk-'],
    keySteps: [
      {
        en: 'Sign in at platform.deepseek.com.',
        bn: 'platform.deepseek.com এ সাইন ইন করুন।',
      },
      {
        en: 'Open API keys → "Create new API key".',
        bn: 'API keys → "Create new API key" খুলুন।',
      },
      {
        en: 'Copy and paste the key here.',
        bn: 'Key টি কপি করে এখানে পেস্ট করুন।',
      },
    ],
    freeTier: 'no',
    browserDirect: 'unknown',
    recommended: [/deepseek-chat/i, /deepseek-reasoner/i],
    notes: {
      en: 'Low-cost strong writing models',
      bn: 'কম খরচে শক্তিশালী লেখার মডেল',
    },
    dashboardUrl: 'https://platform.deepseek.com/usage',
  },
  {
    id: 'mistral',
    name: 'Mistral AI',
    short: 'M',
    color: '#FA520F',
    aliases: ['mistral', 'mixtral', 'codestral', 'le chat'],
    protocol: 'openai',
    baseUrl: 'https://api.mistral.ai/v1',
    modelsPath: '/models',
    keyUrl: 'https://console.mistral.ai/api-keys',
    keySteps: [
      {
        en: 'Sign in at console.mistral.ai.',
        bn: 'console.mistral.ai এ সাইন ইন করুন।',
      },
      {
        en: 'Open API Keys → "Create new key".',
        bn: 'API Keys → "Create new key" খুলুন।',
      },
      {
        en: 'Copy the key and paste it here.',
        bn: 'Key টি কপি করে এখানে পেস্ট করুন।',
      },
    ],
    freeTier: 'some',
    browserDirect: 'unknown',
    recommended: [/mistral-small-latest/i, /mistral-medium-latest/i, /mistral-large-latest/i],
    notes: {
      en: 'European AI models with free experiment tier',
      bn: 'ফ্রি ট্রায়াল টিয়ারসহ ইউরোপিয়ান AI মডেল',
    },
    dashboardUrl: 'https://console.mistral.ai/usage',
  },
  {
    id: 'xai',
    name: 'xAI (Grok)',
    short: 'X',
    color: '#111827',
    aliases: ['xai', 'x.ai', 'grok', 'twitter', 'গ্রক'],
    protocol: 'openai',
    baseUrl: 'https://api.x.ai/v1',
    modelsPath: '/models',
    keyUrl: 'https://console.x.ai',
    keyPrefixes: ['xai-'],
    keySteps: [
      {
        en: 'Sign in at console.x.ai.',
        bn: 'console.x.ai এ সাইন ইন করুন।',
      },
      {
        en: 'Go to API Keys → "Create API key".',
        bn: 'API Keys → "Create API key" এ যান।',
      },
      {
        en: 'Copy the key (starts with xai-) and paste it here.',
        bn: 'Key টি কপি করুন (xai- দিয়ে শুরু) এবং এখানে পেস্ট করুন।',
      },
    ],
    freeTier: 'no',
    browserDirect: 'likely',
    recommended: [/grok-.*(?<!vision)$/i],
    notes: {
      en: 'Grok models by xAI',
      bn: 'xAI-এর Grok মডেল',
    },
    dashboardUrl: 'https://console.x.ai',
  },
  {
    id: 'together',
    name: 'Together AI',
    short: 'T',
    color: '#0F6FFF',
    aliases: ['together', 'together ai', 'llama', 'qwen'],
    protocol: 'openai',
    baseUrl: 'https://api.together.xyz/v1',
    modelsPath: '/models',
    keyUrl: 'https://api.together.ai/settings/api-keys',
    keySteps: [
      {
        en: 'Sign in at api.together.ai.',
        bn: 'api.together.ai এ সাইন ইন করুন।',
      },
      {
        en: 'Copy your key from Settings → API Keys.',
        bn: 'Settings → API Keys থেকে key কপি করুন।',
      },
    ],
    freeTier: 'some',
    browserDirect: 'unknown',
    recommended: [/llama-3\.3-70b/i, /qwen.*72b/i],
    notes: {
      en: 'Open-weight models (Llama, Qwen, DeepSeek)',
      bn: 'ওপেন মডেল (Llama, Qwen, DeepSeek)',
    },
    dashboardUrl: 'https://api.together.ai/settings/billing',
  },
  {
    id: 'cerebras',
    name: 'Cerebras',
    short: 'Cb',
    color: '#F97316',
    aliases: ['cerebras', 'llama', 'fast'],
    protocol: 'openai',
    baseUrl: 'https://api.cerebras.ai/v1',
    modelsPath: '/models',
    keyUrl: 'https://cloud.cerebras.ai',
    keyPrefixes: ['csk-'],
    keySteps: [
      {
        en: 'Sign in at cloud.cerebras.ai.',
        bn: 'cloud.cerebras.ai এ সাইন ইন করুন।',
      },
      {
        en: 'Create an API key (starts with csk-).',
        bn: 'API key তৈরি করুন (csk- দিয়ে শুরু)।',
      },
    ],
    freeTier: 'yes',
    browserDirect: 'unknown',
    recommended: [/llama-3\.3-70b/i, /llama3\.1-8b/i],
    notes: {
      en: 'Very fast inference with free tier',
      bn: 'ফ্রি টিয়ারসহ খুব দ্রুত রেসপন্স',
    },
  },
  {
    id: 'fireworks',
    name: 'Fireworks AI',
    short: 'FW',
    color: '#7C3AED',
    aliases: ['fireworks', 'fireworks ai', 'llama'],
    protocol: 'openai',
    baseUrl: 'https://api.fireworks.ai/inference/v1',
    modelsPath: '/models',
    keyUrl: 'https://fireworks.ai/account/api-keys',
    keyPrefixes: ['fw_'],
    keySteps: [
      {
        en: 'Sign in at fireworks.ai.',
        bn: 'fireworks.ai এ সাইন ইন করুন।',
      },
      {
        en: 'Open Account → API Keys and create a key (fw_...).',
        bn: 'Account → API Keys থেকে key তৈরি করুন (fw_...)।',
      },
    ],
    freeTier: 'some',
    browserDirect: 'unknown',
    recommended: [/llama-v3p3-70b/i, /deepseek-v3/i],
    notes: {
      en: 'Fast hosted open-weight models',
      bn: 'দ্রুত হোস্টেড ওপেন মডেল',
    },
  },
  {
    id: 'sambanova',
    name: 'SambaNova',
    short: 'SN',
    color: '#E11D48',
    aliases: ['sambanova', 'samba', 'llama'],
    protocol: 'openai',
    baseUrl: 'https://api.sambanova.ai/v1',
    modelsPath: '/models',
    keyUrl: 'https://cloud.sambanova.ai/apis',
    keySteps: [
      {
        en: 'Sign in at cloud.sambanova.ai.',
        bn: 'cloud.sambanova.ai এ সাইন ইন করুন।',
      },
      {
        en: 'Go to APIs and create a new key.',
        bn: 'APIs পেজে গিয়ে নতুন key তৈরি করুন।',
      },
    ],
    freeTier: 'some',
    browserDirect: 'unknown',
    recommended: [/Meta-Llama-3\.3-70B/i, /Meta-Llama-3\.1-8B/i],
    notes: {
      en: 'Fast Llama & Qwen hosting',
      bn: 'দ্রুত Llama ও Qwen হোস্টিং',
    },
  },
  {
    id: 'perplexity',
    name: 'Perplexity',
    short: 'Px',
    color: '#20808D',
    aliases: ['perplexity', 'sonar', 'pplx'],
    protocol: 'openai',
    baseUrl: 'https://api.perplexity.ai',
    modelsPath: null,
    keyUrl: 'https://www.perplexity.ai/settings/api',
    keyPrefixes: ['pplx-'],
    keySteps: [
      {
        en: 'Open perplexity.ai → Settings → API.',
        bn: 'perplexity.ai → Settings → API খুলুন।',
      },
      {
        en: 'Generate a key (starts with pplx-) and paste it here.',
        bn: 'Key তৈরি করুন (pplx- দিয়ে শুরু) এবং এখানে পেস্ট করুন।',
      },
    ],
    freeTier: 'no',
    browserDirect: 'unknown',
    staticModels: ['sonar', 'sonar-pro', 'sonar-reasoning'],
    recommended: [/^sonar$/i, /^sonar-pro$/i],
    notes: {
      en: 'No model list API — uses built-in Sonar models',
      bn: 'মডেল লিস্ট API নেই — বিল্ট-ইন Sonar মডেল ব্যবহার করে',
    },
  },
  {
    id: 'huggingface',
    name: 'Hugging Face',
    short: 'HF',
    color: '#EAB308',
    aliases: ['huggingface', 'hugging face', 'hf'],
    protocol: 'openai',
    baseUrl: 'https://router.huggingface.co/v1',
    modelsPath: '/models',
    keyUrl: 'https://huggingface.co/settings/tokens',
    keyPrefixes: ['hf_'],
    keySteps: [
      {
        en: 'Open huggingface.co → Settings → Access Tokens.',
        bn: 'huggingface.co → Settings → Access Tokens খুলুন।',
      },
      {
        en: 'Create a token (starts with hf_) with Inference access.',
        bn: 'Inference পারমিশনসহ টোকেন তৈরি করুন (hf_ দিয়ে শুরু)।',
      },
    ],
    freeTier: 'some',
    browserDirect: 'unknown',
    recommended: [/llama-3\.3-70b/i, /qwen/i],
    notes: {
      en: 'Access open models via Hugging Face Router',
      bn: 'Hugging Face Router দিয়ে ওপেন মডেল ব্যবহার করুন',
    },
  },
  {
    id: 'zai',
    name: 'Z.ai (GLM)',
    short: 'Z',
    color: '#0EA5E9',
    aliases: ['z.ai', 'zai', 'z ai', 'glm', 'zhipu'],
    protocol: 'openai',
    baseUrl: 'https://api.z.ai/api/paas/v4',
    modelsPath: '/models',
    keyUrl: 'https://z.ai/manage-apikey/apikey-list',
    keySteps: [
      {
        en: 'Sign in at z.ai and open Manage API Keys.',
        bn: 'z.ai এ সাইন ইন করে Manage API Keys খুলুন।',
      },
      {
        en: 'Create and copy your API key.',
        bn: 'API key তৈরি করে কপি করুন।',
      },
    ],
    freeTier: 'some',
    browserDirect: 'unknown',
    recommended: [/glm-4\.5/i, /glm-4-flash/i, /glm-4/i],
    notes: {
      en: 'GLM models from Z.ai',
      bn: 'Z.ai-এর GLM মডেল',
    },
  },
  {
    id: 'moonshot',
    name: 'Moonshot (Kimi)',
    short: 'K',
    color: '#1E293B',
    aliases: ['moonshot', 'kimi', 'কিমী'],
    protocol: 'openai',
    baseUrl: 'https://api.moonshot.ai/v1',
    modelsPath: '/models',
    keyUrl: 'https://platform.moonshot.ai/console/api-keys',
    keyPrefixes: ['sk-'],
    keySteps: [
      {
        en: 'Sign in at platform.moonshot.ai.',
        bn: 'platform.moonshot.ai এ সাইন ইন করুন।',
      },
      {
        en: 'Open Console → API Keys and create a key.',
        bn: 'Console → API Keys থেকে key তৈরি করুন।',
      },
    ],
    freeTier: 'no',
    browserDirect: 'unknown',
    recommended: [/kimi-k2/i, /moonshot-v1/i],
    notes: {
      en: 'Kimi long-context models',
      bn: 'Kimi লং-কনটেক্সট মডেল',
    },
  },
  {
    id: 'cohere',
    name: 'Cohere',
    short: 'Co',
    color: '#39594D',
    aliases: ['cohere', 'command'],
    protocol: 'openai',
    baseUrl: 'https://api.cohere.ai/compatibility/v1',
    modelsPath: '/models',
    keyUrl: 'https://dashboard.cohere.com/api-keys',
    keySteps: [
      {
        en: 'Sign in at dashboard.cohere.com.',
        bn: 'dashboard.cohere.com এ সাইন ইন করুন।',
      },
      {
        en: 'Copy a trial or production API key.',
        bn: 'ট্রায়াল বা প্রোডাকশন API key কপি করুন।',
      },
    ],
    freeTier: 'some',
    browserDirect: 'unknown',
    recommended: [/command-a/i, /command-r-plus/i, /command-r/i],
    notes: {
      en: 'Cohere Command models via OpenAI-compat API',
      bn: 'Cohere Command মডেল',
    },
  },
  {
    id: 'nvidia',
    name: 'NVIDIA NIM',
    short: 'NV',
    color: '#76B900',
    aliases: ['nvidia', 'nim', 'nvapi'],
    protocol: 'openai',
    baseUrl: 'https://integrate.api.nvidia.com/v1',
    modelsPath: '/models',
    keyUrl: 'https://build.nvidia.com',
    keyPrefixes: ['nvapi-'],
    keySteps: [
      {
        en: 'Open build.nvidia.com and pick a model.',
        bn: 'build.nvidia.com খুলে একটি মডেল বেছে নিন।',
      },
      {
        en: 'Click "Get API Key" (starts with nvapi-).',
        bn: '"Get API Key" চাপুন (nvapi- দিয়ে শুরু)।',
      },
    ],
    freeTier: 'some',
    browserDirect: 'no',
    recommended: [/llama-3\.3-70b/i, /deepseek/i],
    notes: {
      en: 'Usually blocks direct browser requests (CORS)',
      bn: 'সাধারণত ব্রাউজার থেকে সরাসরি কাজ করে না (CORS)',
    },
  },
  {
    id: 'custom',
    name: 'Custom / Other',
    short: '+',
    color: '#64748B',
    aliases: ['custom', 'other', 'self-hosted', 'ollama', 'lmstudio', 'proxy', 'কাস্টম'],
    protocol: 'openai',
    baseUrl: '',
    modelsPath: '/models',
    keyUrl: '',
    keySteps: [
      {
        en: 'Paste your provider base URL (we clean it up automatically).',
        bn: 'আপনার provider-এর Base URL পেস্ট করুন (আমরা ঠিক করে নেব)।',
      },
      {
        en: 'Paste your API key and tap Test & Save.',
        bn: 'API key পেস্ট করে Test & Save চাপুন।',
      },
    ],
    freeTier: 'no',
    browserDirect: 'unknown',
    recommended: [],
    notes: {
      en: 'Any OpenAI-compatible or Claude-style endpoint',
      bn: 'যেকোনো OpenAI-compatible বা Claude-style endpoint',
    },
  },
];

export function getProvider(id: string): ProviderDef {
  return PROVIDERS.find((p) => p.id === id) ?? PROVIDERS[PROVIDERS.length - 1];
}

export function getPopularProviders(): ProviderDef[] {
  return POPULAR_PROVIDER_IDS.map((id) => getProvider(id));
}

function normalizeQuery(text: string): string {
  return text
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;
  const prev = new Array<number>(b.length + 1);
  const curr = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j];
  }
  return prev[b.length];
}

function scoreProvider(p: ProviderDef, q: string): number {
  const candidates = [p.id, p.name, ...p.aliases].map(normalizeQuery).filter(Boolean);
  let best = 0;

  for (const c of candidates) {
    if (c === q) {
      best = Math.max(best, 100);
      continue;
    }
    const words = c.split(' ');
    if (words.includes(q)) {
      best = Math.max(best, 92);
      continue;
    }
    if (c.startsWith(q)) {
      best = Math.max(best, 78);
      continue;
    }
    if (words.some((w) => w.startsWith(q))) {
      best = Math.max(best, 70);
      continue;
    }
    if (c.includes(q)) {
      best = Math.max(best, 52);
      continue;
    }
    if (q.length >= 5) {
      const distWhole = levenshtein(q, c);
      if (distWhole <= 1) {
        best = Math.max(best, 40);
        continue;
      }
      if (words.some((w) => w.length >= 4 && levenshtein(q, w) <= 1)) {
        best = Math.max(best, 35);
      }
    }
  }
  return best;
}

/**
 * Searches providers with exact alias > prefix > substring > Levenshtein<=1 fuzzy scoring.
 * Empty query returns popular providers first, excluding custom from the top 6.
 */
export function catalogSearch(query: string): ProviderDef[] {
  const q = normalizeQuery(query);
  const popRank = (id: string) => {
    const idx = POPULAR_PROVIDER_IDS.indexOf(id);
    return idx >= 0 ? idx : 100 + PROVIDERS.findIndex((p) => p.id === id);
  };

  if (!q) {
    return [...PROVIDERS].sort((a, b) => popRank(a.id) - popRank(b.id));
  }

  const scored: { p: ProviderDef; score: number; rank: number }[] = [];
  for (const p of PROVIDERS) {
    const score = scoreProvider(p, q);
    if (score > 0) {
      scored.push({ p, score, rank: popRank(p.id) });
    }
  }
  scored.sort((a, b) => b.score - a.score || a.rank - b.rank);
  return scored.map((s) => s.p);
}
