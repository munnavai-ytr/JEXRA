import { z } from 'zod';
import { utf8ByteLength } from './history';

export const CHAT_STORAGE_PREFIX = 'jexra:editChat:v1:';
export const MAX_CHAT_ITEMS = 60;
export const MAX_CHAT_BYTES = 20 * 1024;
export const MAX_CHAT_TEXT_CHARS = 500;
export const MAX_CHAT_WARNINGS = 6;
export const MAX_CHAT_STEPS = 8;

export type ChatProposalStatus =
  | 'pending'
  | 'applied'
  | 'cancelled'
  | 'failed'
  | 'superseded';

export interface ChatUserItem {
  id: string;
  ts: number;
  role: 'user';
  text: string;
  selectionTag?: string;
}

export interface ChatAiTextItem {
  id: string;
  ts: number;
  role: 'ai';
  kind: 'text';
  text: string;
}

export interface ChatAiProposalItem {
  id: string;
  ts: number;
  role: 'ai';
  kind: 'proposal';
  title: string;
  summary: string;
  costLine: string;
  warnings: string[];
  steps?: string[];
  destructive?: boolean;
  status: ChatProposalStatus;
  undoable?: boolean;
}

export interface ChatAiNoticeItem {
  id: string;
  ts: number;
  role: 'ai';
  kind: 'notice';
  tone: 'info' | 'warn';
  text: string;
}

export type ChatItem =
  | ChatUserItem
  | ChatAiTextItem
  | ChatAiProposalItem
  | ChatAiNoticeItem;

export type ChatItemPatch =
  | Partial<Omit<ChatUserItem, 'id' | 'role'>>
  | Partial<Omit<ChatAiTextItem, 'id' | 'role' | 'kind'>>
  | Partial<Omit<ChatAiProposalItem, 'id' | 'role' | 'kind'>>
  | Partial<Omit<ChatAiNoticeItem, 'id' | 'role' | 'kind'>>;

export type EditChatEvent =
  | {
      type: 'confirm';
      requestText?: string;
      title: string;
      summary: string;
      steps: string[];
      costLine: string;
      warnings: string[];
      destructive?: boolean;
      understanding?: string;
      ideas?: string[];
    }
  | {
      type: 'clarify';
      requestText: string;
      question: string;
      options: string[];
      understanding?: string;
    }
  | {
      type: 'applied';
      title: string;
      undoable: boolean;
      autoApplied?: boolean;
      understanding?: string;
      summary?: string;
      steps?: string[];
      costLine?: string;
      warnings?: string[];
      ideas?: string[];
      notice?: { tone: 'info' | 'warn'; text: string };
    }
  | {
      type: 'cancel';
      phase: 'routing' | 'confirm' | 'applying';
      completedSteps?: number;
    }
  | {
      type: 'supersede';
    }
  | {
      type: 'noop';
      reason: string;
      ideas?: string[];
    }
  | {
      type: 'unsupported';
      reason: string;
      ideas?: string[];
    }
  | {
      type: 'blocked';
      reason: string;
      ideas?: string[];
    }
  | {
      type: 'error';
      message: string;
      completedSteps?: number;
      notice?: { tone: 'info' | 'warn'; text: string };
    }
  | {
      type: 'undo';
      label: string;
      remainingUndoCount: number;
    };

export function chatStorageKey(projectId: string): string {
  const clean = projectId.trim();
  return `${CHAT_STORAGE_PREFIX}${clean || 'draft'}`;
}

export function clampChatText(text: string, max = MAX_CHAT_TEXT_CHARS): string {
  const limit = Math.max(0, Math.floor(max));
  if (text.length <= limit) return text;
  return text.slice(0, limit);
}

const ChatProposalStatusSchema = z.enum([
  'pending',
  'applied',
  'cancelled',
  'failed',
  'superseded',
]);

const RawUserSchema = z
  .object({
    id: z.string().min(1).max(120),
    ts: z.number().finite(),
    role: z.literal('user'),
    text: z.string(),
    selectionTag: z.string().optional(),
  })
  .strict();

const RawAiTextSchema = z
  .object({
    id: z.string().min(1).max(120),
    ts: z.number().finite(),
    role: z.literal('ai'),
    kind: z.literal('text'),
    text: z.string(),
  })
  .strict();

const RawAiProposalSchema = z
  .object({
    id: z.string().min(1).max(120),
    ts: z.number().finite(),
    role: z.literal('ai'),
    kind: z.literal('proposal'),
    title: z.string(),
    summary: z.string(),
    costLine: z.string(),
    warnings: z.array(z.string()),
    steps: z.array(z.string()).optional(),
    destructive: z.boolean().optional(),
    status: ChatProposalStatusSchema,
    undoable: z.boolean().optional(),
  })
  .strict();

const RawAiNoticeSchema = z
  .object({
    id: z.string().min(1).max(120),
    ts: z.number().finite(),
    role: z.literal('ai'),
    kind: z.literal('notice'),
    tone: z.enum(['info', 'warn']),
    text: z.string(),
  })
  .strict();

function normalizeChatItem(raw: unknown): ChatItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;

  if (r.role === 'user') {
    const res = RawUserSchema.safeParse(raw);
    if (!res.success) return null;
    const selectionTag = res.data.selectionTag
      ? clampChatText(res.data.selectionTag, 100)
      : undefined;
    return {
      id: res.data.id,
      ts: res.data.ts,
      role: 'user',
      text: clampChatText(res.data.text),
      ...(selectionTag ? { selectionTag } : {}),
    };
  }

  if (r.role === 'ai' && r.kind === 'text') {
    const res = RawAiTextSchema.safeParse(raw);
    if (!res.success) return null;
    return {
      id: res.data.id,
      ts: res.data.ts,
      role: 'ai',
      kind: 'text',
      text: clampChatText(res.data.text),
    };
  }

  if (r.role === 'ai' && r.kind === 'proposal') {
    const res = RawAiProposalSchema.safeParse(raw);
    if (!res.success) return null;
    const item: ChatAiProposalItem = {
      id: res.data.id,
      ts: res.data.ts,
      role: 'ai',
      kind: 'proposal',
      title: clampChatText(res.data.title, 180),
      summary: clampChatText(res.data.summary, MAX_CHAT_TEXT_CHARS),
      costLine: clampChatText(res.data.costLine, 180),
      warnings: res.data.warnings
        .slice(0, MAX_CHAT_WARNINGS)
        .map((w) => clampChatText(w, 240)),
      status: res.data.status,
    };
    if (res.data.steps && res.data.steps.length > 0) {
      item.steps = res.data.steps
        .slice(0, MAX_CHAT_STEPS)
        .map((s) => clampChatText(s, 240));
    }
    if (res.data.destructive !== undefined) {
      item.destructive = res.data.destructive;
    }
    if (res.data.undoable !== undefined) {
      item.undoable = res.data.undoable;
    }
    return item;
  }

  if (r.role === 'ai' && r.kind === 'notice') {
    const res = RawAiNoticeSchema.safeParse(raw);
    if (!res.success) return null;
    return {
      id: res.data.id,
      ts: res.data.ts,
      role: 'ai',
      kind: 'notice',
      tone: res.data.tone,
      text: clampChatText(res.data.text),
    };
  }

  return null;
}

function clampNormalizedItem(item: ChatItem): ChatItem {
  if (item.role === 'user') {
    const selectionTag = item.selectionTag
      ? clampChatText(item.selectionTag, 100)
      : undefined;
    return {
      ...item,
      text: clampChatText(item.text),
      ...(selectionTag ? { selectionTag } : {}),
    };
  }
  if (item.kind === 'text') {
    return {
      ...item,
      text: clampChatText(item.text),
    };
  }
  if (item.kind === 'notice') {
    return {
      ...item,
      text: clampChatText(item.text),
    };
  }
  const out: ChatAiProposalItem = {
    ...item,
    title: clampChatText(item.title, 180),
    summary: clampChatText(item.summary, MAX_CHAT_TEXT_CHARS),
    costLine: clampChatText(item.costLine, 180),
    warnings: item.warnings
      .slice(0, MAX_CHAT_WARNINGS)
      .map((w) => clampChatText(w, 240)),
  };
  if (item.steps) {
    out.steps = item.steps
      .slice(0, MAX_CHAT_STEPS)
      .map((s) => clampChatText(s, 240));
  }
  return out;
}

export function trimLog(
  log: readonly ChatItem[],
  maxItems = MAX_CHAT_ITEMS,
  maxBytes = MAX_CHAT_BYTES
): ChatItem[] {
  const safeMaxItems = Math.max(0, Math.floor(maxItems));
  const safeMaxBytes = Math.max(2, Math.floor(maxBytes));
  if (safeMaxItems === 0 || log.length === 0) return [];

  const sliced = log.slice(-safeMaxItems).map(clampNormalizedItem);
  while (sliced.length > 0 && utf8ByteLength(JSON.stringify(sliced)) > safeMaxBytes) {
    sliced.shift();
  }
  return sliced;
}

export function appendItem(log: readonly ChatItem[], item: ChatItem): ChatItem[] {
  return trimLog([...log, clampNormalizedItem(item)]);
}

export function updateItem(
  log: readonly ChatItem[],
  id: string,
  patch: ChatItemPatch
): ChatItem[] {
  let changed = false;
  const next = log.map((entry) => {
    if (entry.id !== id) return entry;
    changed = true;
    const merged = { ...entry, ...patch, id: entry.id, role: entry.role } as ChatItem;
    return clampNormalizedItem(merged);
  });
  return changed ? trimLog(next) : trimLog(log);
}

export function supersedePendingProposals(log: readonly ChatItem[]): ChatItem[] {
  let changed = false;
  const next = log.map((entry) => {
    if (entry.role === 'ai' && entry.kind === 'proposal' && entry.status === 'pending') {
      changed = true;
      return { ...entry, status: 'superseded' as const, undoable: false };
    }
    return entry;
  });
  return changed ? next : [...log];
}

export function markLatestAppliedUndoable(
  log: readonly ChatItem[],
  undoAvailable: boolean
): ChatItem[] {
  let latestAppliedId: string | null = null;
  if (undoAvailable) {
    for (let i = log.length - 1; i >= 0; i -= 1) {
      const item = log[i];
      if (item.role === 'ai' && item.kind === 'proposal' && item.status === 'applied') {
        latestAppliedId = item.id;
        break;
      }
    }
  }

  return log.map((item) => {
    if (item.role !== 'ai' || item.kind !== 'proposal') return item;
    const shouldBeUndoable = latestAppliedId !== null && item.id === latestAppliedId;
    if (Boolean(item.undoable) === shouldBeUndoable) return item;
    if (shouldBeUndoable) {
      return { ...item, undoable: true };
    }
    const copy: ChatAiProposalItem = { ...item };
    delete copy.undoable;
    return copy;
  });
}

export function serializeLog(log: readonly ChatItem[]): string {
  return JSON.stringify(trimLog(log));
}

export function parseLog(raw: string | null | undefined): ChatItem[] {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  let decoded: unknown;
  try {
    decoded = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(decoded)) return [];
  const valid: ChatItem[] = [];
  for (const entry of decoded) {
    const clean = normalizeChatItem(entry);
    if (clean) valid.push(clean);
  }
  return trimLog(valid);
}

export interface RecentChatTurn {
  role: 'user' | 'ai';
  text: string;
}

export const MAX_RECENT_CHAT_TURNS = 8;
export const MAX_RECENT_CHAT_TURN_CHARS = 160;
export const MAX_RECENT_CHAT_BLOCK_CHARS = 1200;

function cleanRecentTurnText(raw: string, maxLen = MAX_RECENT_CHAT_TURN_CHARS): string {
  const clean = raw
    .replace(/```+/g, '')
    .replace(/<[^>]*>/g, '')
    .replace(/[<>]/g, '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return '';
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, Math.max(0, maxLen - 1))}…`;
}

export function formatRecentChatBlock(turns: readonly RecentChatTurn[]): string {
  return turns
    .map((t) => `${t.role === 'user' ? 'User' : 'AI'}: ${t.text}`)
    .join('\n');
}

export function buildRecentChatTurns(
  items: readonly ChatItem[],
  maxTurns = MAX_RECENT_CHAT_TURNS,
  maxTotalChars = MAX_RECENT_CHAT_BLOCK_CHARS
): RecentChatTurn[] {
  const limitTurns = Math.max(0, Math.trunc(maxTurns));
  const limitChars = Math.max(0, Math.trunc(maxTotalChars));
  if (limitTurns === 0 || limitChars === 0 || items.length === 0) return [];

  const converted: RecentChatTurn[] = [];
  for (const item of items) {
    if (item.role === 'user') {
      const text = cleanRecentTurnText(item.text);
      if (text) converted.push({ role: 'user', text });
      continue;
    }
    if (item.kind === 'text' || item.kind === 'notice') {
      const text = cleanRecentTurnText(item.text);
      if (text) converted.push({ role: 'ai', text });
      continue;
    }
    if (item.kind === 'proposal') {
      const statusLabel = item.status === 'superseded' ? 'cancelled' : item.status;
      const titleClean = cleanRecentTurnText(
        item.title,
        Math.max(20, MAX_RECENT_CHAT_TURN_CHARS - statusLabel.length - 3)
      );
      if (titleClean) {
        converted.push({ role: 'ai', text: `${titleClean} (${statusLabel})` });
      }
    }
  }

  const sliced = converted.slice(-limitTurns);
  while (sliced.length > 0 && formatRecentChatBlock(sliced).length > limitChars) {
    sliced.shift();
  }
  return sliced;
}

export type ComposerSubmitRoute =
  | { kind: 'clarify_answer'; answer: string }
  | { kind: 'new_request'; requestText: string };

export function decideComposerSubmitRoute(
  phase: string | null | undefined,
  text: string
): ComposerSubmitRoute {
  const clean = text.trim();
  if (phase === 'clarify') {
    return { kind: 'clarify_answer', answer: clean };
  }
  return { kind: 'new_request', requestText: clean };
}

