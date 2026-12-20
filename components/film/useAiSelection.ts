'use client';

import { useEffect, useMemo } from 'react';
import { defaultModelFor, getCachedModelEntry } from '@/lib/ai/models';
import { getProvider } from '@/lib/ai/providers';
import type { SavedKey } from '@/lib/ai/types';
import { useAiStore } from '@/lib/ai/useAiStore';

export function resolveModelForKey(
  savedKey: SavedKey | null,
  lastModelId: string | null
): string {
  if (!savedKey) return '';
  if (savedKey.lastModelId?.trim()) return savedKey.lastModelId.trim();
  if (lastModelId?.trim()) return lastModelId.trim();
  if (savedKey.manualModelId?.trim()) return savedKey.manualModelId.trim();

  const cached = getCachedModelEntry(savedKey.id);
  if (cached && cached.models.length > 0) {
    const picked = defaultModelFor(savedKey.providerId, cached.models);
    if (picked) return picked;
  }

  const provider = getProvider(savedKey.providerId);
  return provider.staticModels?.[0] ?? '';
}

export function useAiSelection() {
  const keys = useAiStore((s) => s.keys);
  const missingSecrets = useAiStore((s) => s.missingSecrets);
  const activeKeyId = useAiStore((s) => s.activeKeyId);
  const lastModelId = useAiStore((s) => s.lastModelId);
  const hydrated = useAiStore((s) => s.hydrated);
  const hydrate = useAiStore((s) => s.hydrate);
  const setActiveKey = useAiStore((s) => s.setActiveKey);
  const setActiveModel = useAiStore((s) => s.setActiveModel);
  const touchKeyUsed = useAiStore((s) => s.touchKeyUsed);
  const recordTest = useAiStore((s) => s.recordTest);

  useEffect(() => {
    if (!hydrated) {
      void hydrate();
    }
  }, [hydrated, hydrate]);

  const activeKey = useMemo<SavedKey | null>(() => {
    if (!keys.length) return null;
    if (activeKeyId) {
      const found = keys.find((k) => k.id === activeKeyId);
      if (found) return found;
    }
    return keys.find((k) => !missingSecrets[k.id]) ?? keys[0] ?? null;
  }, [keys, activeKeyId, missingSecrets]);

  const activeModelId = useMemo(
    () => resolveModelForKey(activeKey, lastModelId),
    [activeKey, lastModelId]
  );

  const needsSecret = Boolean(activeKey && missingSecrets[activeKey.id]);
  const isReady = Boolean(activeKey && !needsSecret && activeModelId);

  return useMemo(
    () => ({
      keys,
      missingSecrets,
      activeKeyId,
      activeKey,
      activeModelId,
      hydrated,
      needsSecret,
      isReady,
      setActiveKey,
      setActiveModel,
      touchKeyUsed,
      recordTest,
    }),
    [
      keys,
      missingSecrets,
      activeKeyId,
      activeKey,
      activeModelId,
      hydrated,
      needsSecret,
      isReady,
      setActiveKey,
      setActiveModel,
      touchKeyUsed,
      recordTest,
    ]
  );
}
