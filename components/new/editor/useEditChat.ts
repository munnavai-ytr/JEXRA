'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  appendItem,
  chatStorageKey,
  markLatestAppliedUndoable,
  parseLog,
  serializeLog,
  supersedePendingProposals,
  updateItem,
  type ChatAiProposalItem,
  type ChatItem,
  type ChatItemPatch,
} from '@/lib/edit';

function readStoredChat(projectScopeId: string): ChatItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(chatStorageKey(projectScopeId));
    return parseLog(raw);
  } catch {
    return [];
  }
}

function writeStoredChat(projectScopeId: string, items: readonly ChatItem[]): void {
  if (typeof window === 'undefined') return;
  try {
    const key = chatStorageKey(projectScopeId);
    if (items.length === 0) {
      window.localStorage.removeItem(key);
    } else {
      window.localStorage.setItem(key, serializeLog(items));
    }
  } catch {
    // Ignore storage quota or restricted context errors
  }
}

export interface UseEditChatReturn {
  items: ChatItem[];
  addUser: (text: string, selectionTag?: string) => string;
  addAiText: (text: string) => string;
  addAiProposal: (
    proposal: Omit<ChatAiProposalItem, 'id' | 'ts' | 'role' | 'kind'>
  ) => string;
  addAiNotice: (tone: 'info' | 'warn', text: string) => string;
  patchItem: (id: string, patch: ChatItemPatch) => void;
  supersedePending: () => void;
  markLatestPending: (
    patch: Partial<Omit<ChatAiProposalItem, 'id' | 'role' | 'kind'>>
  ) => string | null;
  clearUndoableOnUndo: (remainingUndoCount: number) => void;
  clear: () => void;
}

export function useEditChat(projectScopeId: string): UseEditChatReturn {
  const scope = projectScopeId.trim() || 'draft';
  const [items, setItems] = useState<ChatItem[]>(() => readStoredChat(scope));

  const scopeRef = useRef(scope);
  const seqRef = useRef(0);
  const saveTimerRef = useRef<number | null>(null);
  const itemsRef = useRef<ChatItem[]>(items);

  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  useEffect(() => {
    if (scopeRef.current === scope) return;
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
      writeStoredChat(scopeRef.current, itemsRef.current);
    }
    scopeRef.current = scope;
    const loaded = readStoredChat(scope);
    itemsRef.current = loaded;
    Promise.resolve().then(() => {
      setItems(loaded);
    });
  }, [scope]);

  useEffect(() => {
    return () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
        writeStoredChat(scopeRef.current, itemsRef.current);
      }
    };
  }, []);

  const nextId = useCallback((prefix: string) => {
    seqRef.current += 1;
    return `${prefix}_${Date.now()}_${seqRef.current}`;
  }, []);

  const commit = useCallback((updater: (prev: ChatItem[]) => ChatItem[]) => {
    setItems((prev) => {
      const next = updater(prev);
      itemsRef.current = next;
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
      const targetScope = scopeRef.current;
      saveTimerRef.current = window.setTimeout(() => {
        saveTimerRef.current = null;
        writeStoredChat(targetScope, itemsRef.current);
      }, 300);
      return next;
    });
  }, []);

  const addUser = useCallback(
    (text: string, selectionTag?: string): string => {
      const id = nextId('u');
      const now = Date.now();
      commit((prev) =>
        appendItem(supersedePendingProposals(prev), {
          id,
          ts: now,
          role: 'user',
          text,
          ...(selectionTag ? { selectionTag } : {}),
        })
      );
      return id;
    },
    [commit, nextId]
  );

  const addAiText = useCallback(
    (text: string): string => {
      const id = nextId('a');
      const now = Date.now();
      commit((prev) =>
        appendItem(prev, {
          id,
          ts: now,
          role: 'ai',
          kind: 'text',
          text,
        })
      );
      return id;
    },
    [commit, nextId]
  );

  const addAiProposal = useCallback(
    (proposal: Omit<ChatAiProposalItem, 'id' | 'ts' | 'role' | 'kind'>): string => {
      const id = nextId('p');
      const now = Date.now();
      commit((prev) => {
        const appended = appendItem(supersedePendingProposals(prev), {
          id,
          ts: now,
          role: 'ai',
          kind: 'proposal',
          ...proposal,
        });
        if (proposal.status === 'applied') {
          return markLatestAppliedUndoable(appended, Boolean(proposal.undoable));
        }
        return appended;
      });
      return id;
    },
    [commit, nextId]
  );

  const addAiNotice = useCallback(
    (tone: 'info' | 'warn', text: string): string => {
      const id = nextId('n');
      const now = Date.now();
      commit((prev) =>
        appendItem(prev, {
          id,
          ts: now,
          role: 'ai',
          kind: 'notice',
          tone,
          text,
        })
      );
      return id;
    },
    [commit, nextId]
  );

  const patchItem = useCallback(
    (id: string, patch: ChatItemPatch) => {
      commit((prev) => updateItem(prev, id, patch));
    },
    [commit]
  );

  const supersedePending = useCallback(() => {
    commit((prev) => supersedePendingProposals(prev));
  }, [commit]);

  const markLatestPending = useCallback(
    (patch: Partial<Omit<ChatAiProposalItem, 'id' | 'role' | 'kind'>>): string | null => {
      let targetId: string | null = null;
      const snapshot = itemsRef.current;
      for (let i = snapshot.length - 1; i >= 0; i -= 1) {
        const entry = snapshot[i];
        if (entry.role === 'ai' && entry.kind === 'proposal' && entry.status === 'pending') {
          targetId = entry.id;
          break;
        }
      }
      if (!targetId) return null;
      const id = targetId;
      commit((prev) => {
        const updated = updateItem(prev, id, patch);
        if (patch.status === 'applied') {
          return markLatestAppliedUndoable(updated, Boolean(patch.undoable));
        }
        return updated;
      });
      return id;
    },
    [commit]
  );

  const clearUndoableOnUndo = useCallback(
    (remainingUndoCount: number) => {
      commit((prev) => {
        if (remainingUndoCount <= 0) {
          return markLatestAppliedUndoable(prev, false);
        }
        let clearedOne = false;
        const next = prev.map((entry) => {
          if (
            !clearedOne &&
            entry.role === 'ai' &&
            entry.kind === 'proposal' &&
            entry.undoable
          ) {
            clearedOne = true;
            const copy = { ...entry };
            delete copy.undoable;
            return copy;
          }
          return entry;
        });
        return clearedOne ? next : markLatestAppliedUndoable(prev, false);
      });
    },
    [commit]
  );

  const clear = useCallback(() => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    itemsRef.current = [];
    setItems([]);
    writeStoredChat(scopeRef.current, []);
  }, []);

  return {
    items,
    addUser,
    addAiText,
    addAiProposal,
    addAiNotice,
    patchItem,
    supersedePending,
    markLatestPending,
    clearUndoableOnUndo,
    clear,
  };
}
