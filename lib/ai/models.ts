import { getProvider } from './providers.ts';
import type { ModelInfo } from './types.ts';

const MODEL_CACHE_PREFIX = 'jexra.ai.models.v1:';
const FAV_STORAGE_KEY = 'jexra.ai.fav.v1';
const MODEL_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const MAX_CACHED_MODELS = 400;

const memModelCache = new Map<string, { ts: number; models: ModelInfo[] }>();

const NON_CHAT_RE =
  /embed|whisper|tts|transcrib|moderation|rerank|dall-e|imagen|image-|-image|veo|sora|guard|realtime|audio|speech|aqa|ocr|similarity|search-preview|computer-use/i;
const FAST_RE = /flash|mini|nano|haiku|instant|lite|small|turbo|8b|scout/i;
const REASONING_RE = /(^|[-/])(o1|o3|o4|r1)|thinking|reason/i;

export function stripGeminiPrefix(id: string): string {
  return id.replace(/^models\//i, '').trim();
}

function toFiniteNum(v: unknown): number | undefined {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return undefined;
}

function detectFamily(providerId: string, id: string): { family: string; vendor?: string } {
  const cleanId = id.trim();
  if (providerId === 'openrouter' && cleanId.includes('/')) {
    const vendor = cleanId.split('/')[0];
    const labelMap: Record<string, string> = {
      google: 'Google',
      openai: 'OpenAI',
      anthropic: 'Anthropic',
      'meta-llama': 'Meta Llama',
      deepseek: 'DeepSeek',
      mistralai: 'Mistral',
      qwen: 'Qwen',
      'x-ai': 'xAI',
      cohere: 'Cohere',
    };
    return { family: labelMap[vendor] ?? vendor, vendor };
  }

  const lower = cleanId.toLowerCase();
  if (/^gpt-5/.test(lower)) return { family: 'GPT-5' };
  if (/^gpt-4\.1/.test(lower)) return { family: 'GPT-4.1' };
  if (/^gpt-4o/.test(lower)) return { family: 'GPT-4o' };
  if (/^gpt-4/.test(lower)) return { family: 'GPT-4' };
  if (/^(o1|o3|o4)\b|^o[134]-/.test(lower)) return { family: 'o-series' };
  if (/gemini-3/.test(lower)) return { family: 'Gemini 3' };
  if (/gemini-2\.5/.test(lower)) return { family: 'Gemini 2.5' };
  if (/gemini-2\.0/.test(lower)) return { family: 'Gemini 2.0' };
  if (/gemini-1\.5/.test(lower)) return { family: 'Gemini 1.5' };
  if (/gemini/.test(lower)) return { family: 'Gemini' };
  if (/claude.*opus/.test(lower)) return { family: 'Claude Opus' };
  if (/claude.*sonnet/.test(lower)) return { family: 'Claude Sonnet' };
  if (/claude.*haiku/.test(lower)) return { family: 'Claude Haiku' };
  if (/claude/.test(lower)) return { family: 'Claude' };
  if (/llama/.test(lower)) return { family: 'Llama' };
  if (/qwen/.test(lower)) return { family: 'Qwen' };
  if (/deepseek/.test(lower)) return { family: 'DeepSeek' };
  if (/mistral|mixtral/.test(lower)) return { family: 'Mistral' };
  if (/grok/.test(lower)) return { family: 'Grok' };
  if (/sonar/.test(lower)) return { family: 'Sonar' };
  if (/glm/.test(lower)) return { family: 'GLM' };
  if (/kimi|moonshot/.test(lower)) return { family: 'Kimi' };
  if (/command/.test(lower)) return { family: 'Command' };
  return { family: 'Other' };
}

function compareNaturalDesc(a: string, b: string): number {
  const re = /(\d+(?:\.\d+)?|\D+)/g;
  const pa = a.match(re) ?? [a];
  const pb = b.match(re) ?? [b];
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const sa = pa[i] ?? '';
    const sb = pb[i] ?? '';
    if (sa === sb) continue;
    const na = Number(sa);
    const nb = Number(sb);
    if (Number.isFinite(na) && Number.isFinite(nb) && sa.trim() !== '' && sb.trim() !== '') {
      return nb - na;
    }
    return sa.localeCompare(sb);
  }
  return 0;
}

function parseTimestamp(v: unknown): number | undefined {
  if (typeof v === 'number' && Number.isFinite(v)) {
    // OpenAI returns epoch seconds; normalize to ms
    return v < 1e12 ? v * 1000 : v;
  }
  if (typeof v === 'string' && v.trim()) {
    const parsed = Date.parse(v);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function isChatModel(id: string, raw: Record<string, unknown>, providerId: string): boolean {
  if (NON_CHAT_RE.test(id)) return false;
  if (providerId === 'openrouter') {
    const arch = raw.architecture;
    if (arch && typeof arch === 'object') {
      const outMods = (arch as Record<string, unknown>).output_modalities;
      if (Array.isArray(outMods) && outMods.length > 0 && !outMods.includes('text')) {
        return false;
      }
    }
  }
  return true;
}

function markRecommended(providerId: string, models: ModelInfo[]): ModelInfo[] {
  const provider = getProvider(providerId);
  const patterns = provider.recommended ?? [];
  const chosenIds = new Set<string>();

  for (const re of patterns) {
    if (chosenIds.size >= 4) break;
    const matches = models
      .filter((m) => m.chat && !chosenIds.has(m.id) && re.test(m.id))
      .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0) || compareNaturalDesc(a.id, b.id));
    for (const m of matches) {
      if (chosenIds.size >= 4) break;
      chosenIds.add(m.id);
    }
  }

  return models.map((m) => ({
    ...m,
    recommended: chosenIds.has(m.id),
  }));
}

/**
 * Normalizes model list payloads across OpenAI-compat, OpenRouter, Anthropic,
 * Gemini-compat, and static fallbacks. Never throws on unknown/malformed entries.
 */
export function normalizeModels(providerId: string, raw: unknown): ModelInfo[] {
  const provider = getProvider(providerId);
  const entries: unknown[] = (() => {
    if (Array.isArray(raw)) return raw;
    if (raw && typeof raw === 'object') {
      const r = raw as Record<string, unknown>;
      if (Array.isArray(r.data)) return r.data;
      if (Array.isArray(r.models)) return r.models;
    }
    return [];
  })();

  const seen = new Set<string>();
  const out: ModelInfo[] = [];

  for (const item of entries) {
    if (!item) continue;
    let rec: Record<string, unknown>;
    let rawId: string;
    if (typeof item === 'string') {
      rawId = item;
      rec = { id: item };
    } else if (typeof item === 'object') {
      rec = item as Record<string, unknown>;
      const candidate =
        typeof rec.id === 'string'
          ? rec.id
          : typeof rec.name === 'string'
            ? rec.name
            : '';
      rawId = candidate;
    } else {
      continue;
    }

    const id = providerId === 'gemini' ? stripGeminiPrefix(rawId) : rawId.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);

    const displayName =
      typeof rec.display_name === 'string' && rec.display_name.trim()
        ? rec.display_name.trim()
        : typeof rec.displayName === 'string' && rec.displayName.trim()
          ? rec.displayName.trim()
          : typeof rec.name === 'string' && rec.name.trim() && rec.name.trim() !== rawId
            ? rec.name.trim()
            : id;

    let priceIn: number | undefined;
    let priceOut: number | undefined;
    let free = false;

    if (providerId === 'openrouter') {
      const pricing = rec.pricing;
      if (pricing && typeof pricing === 'object') {
        const pr = pricing as Record<string, unknown>;
        const pIn = toFiniteNum(pr.prompt);
        const pOut = toFiniteNum(pr.completion);
        if (pIn !== undefined) priceIn = Math.round(pIn * 1_000_000 * 1000) / 1000;
        if (pOut !== undefined) priceOut = Math.round(pOut * 1_000_000 * 1000) / 1000;
        if (pIn === 0 && pOut === 0) free = true;
      }
      if (id.endsWith(':free')) free = true;
    } else if (id.endsWith(':free')) {
      free = true;
    }

    const ctx =
      toFiniteNum(rec.context_length) ??
      toFiniteNum(rec.inputTokenLimit) ??
      toFiniteNum(rec.contextWindow);

    const { family, vendor } = detectFamily(providerId, id);
    const createdAt = parseTimestamp(rec.created_at ?? rec.created);

    out.push({
      id,
      name: displayName,
      family,
      ...(vendor ? { vendor } : {}),
      ...(ctx !== undefined && ctx > 0 ? { ctx } : {}),
      ...(priceIn !== undefined ? { priceIn } : {}),
      ...(priceOut !== undefined ? { priceOut } : {}),
      free,
      fast: FAST_RE.test(id),
      reasoning: REASONING_RE.test(id),
      recommended: false,
      ...(createdAt !== undefined ? { createdAt } : {}),
      chat: isChatModel(id, rec, providerId),
    });
  }

  if (out.length === 0 && provider.staticModels && provider.staticModels.length > 0) {
    return normalizeModels(
      providerId,
      provider.staticModels.map((id) => ({ id }))
    );
  }

  const withRec = markRecommended(providerId, out);
  withRec.sort(
    (a, b) =>
      Number(b.recommended) - Number(a.recommended) ||
      (b.createdAt ?? 0) - (a.createdAt ?? 0) ||
      compareNaturalDesc(a.id, b.id) ||
      a.name.localeCompare(b.name)
  );
  return withRec.slice(0, MAX_CACHED_MODELS);
}

export function defaultModelFor(providerId: string, models: readonly ModelInfo[]): string {
  const rec = models.find((m) => m.recommended && m.chat);
  if (rec) return rec.id;
  const firstChat = models.find((m) => m.chat);
  if (firstChat) return firstChat.id;
  const staticFirst = getProvider(providerId).staticModels?.[0];
  return staticFirst ?? models[0]?.id ?? '';
}

export interface ModelGroup {
  family: string;
  models: ModelInfo[];
  newestTs: number;
}

export type ModelFilter = 'recommended' | 'free' | 'fast' | 'all';

export function groupModels(
  models: readonly ModelInfo[],
  opts: {
    query?: string;
    filter?: ModelFilter;
    showNonChat?: boolean;
  } = {}
): ModelGroup[] {
  const q = (opts.query ?? '').trim().toLowerCase();
  const filter = opts.filter ?? 'all';
  const showNonChat = Boolean(opts.showNonChat);

  const filtered = models.filter((m) => {
    if (!showNonChat && !m.chat) return false;
    if (filter === 'recommended' && !m.recommended) return false;
    if (filter === 'free' && !m.free) return false;
    if (filter === 'fast' && !m.fast) return false;
    if (q) {
      const hay = `${m.id} ${m.name} ${m.family} ${m.vendor ?? ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const byFamily = new Map<string, ModelInfo[]>();
  for (const m of filtered) {
    const arr = byFamily.get(m.family);
    if (arr) arr.push(m);
    else byFamily.set(m.family, [m]);
  }

  const groups: ModelGroup[] = [];
  for (const [family, items] of byFamily.entries()) {
    items.sort(
      (a, b) =>
        (b.createdAt ?? 0) - (a.createdAt ?? 0) ||
        compareNaturalDesc(a.id, b.id) ||
        a.name.localeCompare(b.name)
    );
    const newestTs = items.reduce((mx, m) => Math.max(mx, m.createdAt ?? 0), 0);
    groups.push({ family, models: items, newestTs });
  }

  groups.sort(
    (a, b) =>
      b.newestTs - a.newestTs ||
      compareNaturalDesc(a.models[0]?.id ?? a.family, b.models[0]?.id ?? b.family) ||
      a.family.localeCompare(b.family)
  );
  return groups;
}

export function getCachedModelEntry(
  keyId: string,
  nowMs = Date.now()
): { ts: number; models: ModelInfo[]; stale: boolean } | null {
  const mem = memModelCache.get(keyId);
  if (mem) {
    return { ts: mem.ts, models: mem.models, stale: nowMs - mem.ts >= MODEL_CACHE_TTL_MS };
  }
  if (typeof window !== 'undefined') {
    try {
      const raw = window.localStorage.getItem(`${MODEL_CACHE_PREFIX}${keyId}`);
      if (raw) {
        const parsed = JSON.parse(raw) as { ts?: number; models?: ModelInfo[] };
        if (typeof parsed.ts === 'number' && Array.isArray(parsed.models)) {
          memModelCache.set(keyId, { ts: parsed.ts, models: parsed.models });
          return {
            ts: parsed.ts,
            models: parsed.models,
            stale: nowMs - parsed.ts >= MODEL_CACHE_TTL_MS,
          };
        }
      }
    } catch {
      // ignore
    }
  }
  return null;
}

export function saveCachedModels(keyId: string, models: readonly ModelInfo[], nowMs = Date.now()): void {
  const trimmed = models.slice(0, MAX_CACHED_MODELS);
  memModelCache.set(keyId, { ts: nowMs, models: trimmed });
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(
        `${MODEL_CACHE_PREFIX}${keyId}`,
        JSON.stringify({ ts: nowMs, models: trimmed })
      );
    } catch {
      // ignore quota errors
    }
  }
}

export function clearCachedModels(keyId?: string): void {
  if (keyId) {
    memModelCache.delete(keyId);
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.removeItem(`${MODEL_CACHE_PREFIX}${keyId}`);
      } catch {
        // ignore
      }
    }
    return;
  }
  memModelCache.clear();
  if (typeof window !== 'undefined') {
    try {
      const toRemove: string[] = [];
      for (let i = 0; i < window.localStorage.length; i++) {
        const k = window.localStorage.key(i);
        if (k && k.startsWith(MODEL_CACHE_PREFIX)) toRemove.push(k);
      }
      for (const k of toRemove) window.localStorage.removeItem(k);
    } catch {
      // ignore
    }
  }
}

export function loadFavorites(providerId: string): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(FAV_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const list = parsed?.[providerId];
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function toggleFavorite(providerId: string, modelId: string): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(FAV_STORAGE_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, string[]>) : {};
    const current = Array.isArray(map[providerId]) ? [...map[providerId]] : [];
    const idx = current.indexOf(modelId);
    if (idx >= 0) current.splice(idx, 1);
    else current.unshift(modelId);
    map[providerId] = current.slice(0, 50);
    window.localStorage.setItem(FAV_STORAGE_KEY, JSON.stringify(map));
    return map[providerId];
  } catch {
    return [];
  }
}
