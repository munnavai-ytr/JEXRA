'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { AiStudioPanel } from '@/components/lab/AiStudioPanel';
import { KeyPickerSheet } from '@/components/new/KeyPickerSheet';
import { ModelPickerSheet } from '@/components/new/ModelPickerSheet';
import { AddKeyFlow } from '@/components/settings/keys/AddKeyFlow';
import { createChatClient } from '@/lib/ai/client';
import { keyVault } from '@/lib/ai/keyVault';
import { defaultModelFor, getCachedModelEntry } from '@/lib/ai/models';
import { getProvider } from '@/lib/ai/providers';
import type { SavedKey } from '@/lib/ai/types';
import { useAiStore } from '@/lib/ai/useAiStore';
import { createLabStudioLibrary } from '@/lib/lab/studioLibrary';
import { makeStudioLlm, mapStudioError } from '@/lib/studioLlmAdapter';
import type { StudioLlm } from '@/lib/shortkit/studio/host';

function resolveModel(savedKey: SavedKey | null, lastModelId: string | null): string {
  if (!savedKey) return '';
  if (savedKey.lastModelId?.trim()) return savedKey.lastModelId.trim();
  if (lastModelId?.trim()) return lastModelId.trim();
  if (savedKey.manualModelId?.trim()) return savedKey.manualModelId.trim();
  const cached = getCachedModelEntry(savedKey.id);
  if (cached && cached.models.length > 0) {
    const picked = defaultModelFor(savedKey.providerId, cached.models);
    if (picked) return picked;
  }
  return getProvider(savedKey.providerId).staticModels?.[0] ?? '';
}

export default function LabAiStudioPage() {
  const keys = useAiStore((s) => s.keys);
  const missingSecrets = useAiStore((s) => s.missingSecrets);
  const activeKeyId = useAiStore((s) => s.activeKeyId);
  const lastModelId = useAiStore((s) => s.lastModelId);
  const hydrated = useAiStore((s) => s.hydrated);
  const hydrate = useAiStore((s) => s.hydrate);
  const setActiveKey = useAiStore((s) => s.setActiveKey);
  const setActiveModel = useAiStore((s) => s.setActiveModel);

  const [keyPickerOpen, setKeyPickerOpen] = useState(false);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [addKeyOpen, setAddKeyOpen] = useState(false);
  const [secretEntry, setSecretEntry] = useState<{ keyId: string; value: string | null } | null>(null);

  useEffect(() => {
    if (!hydrated) void hydrate();
  }, [hydrated, hydrate]);

  const activeKey = useMemo<SavedKey | null>(() => {
    if (!keys.length) return null;
    if (activeKeyId) {
      const hit = keys.find((k) => k.id === activeKeyId);
      if (hit) return hit;
    }
    return keys.find((k) => !missingSecrets[k.id]) ?? keys[0] ?? null;
  }, [keys, activeKeyId, missingSecrets]);

  const modelId = useMemo(() => resolveModel(activeKey, lastModelId), [activeKey, lastModelId]);
  const keyMissingSecret = Boolean(activeKey && missingSecrets[activeKey.id]);

  useEffect(() => {
    let alive = true;
    const keyId = activeKey?.id;
    if (!keyId || keyMissingSecret) return;
    void keyVault.getSecret(keyId).then((val) => {
      if (alive) setSecretEntry({ keyId, value: val });
    });
    return () => {
      alive = false;
    };
  }, [activeKey?.id, keyMissingSecret]);

  const secret = activeKey && !keyMissingSecret && secretEntry?.keyId === activeKey.id
    ? secretEntry.value
    : null;

  const library = useMemo(() => createLabStudioLibrary(), []);

  const llm = useMemo<StudioLlm | null>(() => {
    if (!activeKey || !secret || !modelId) return null;
    const client = createChatClient(activeKey, secret);
    return makeStudioLlm(client, modelId);
  }, [activeKey, secret, modelId]);

  const isAiReady = Boolean(llm && activeKey && !keyMissingSecret && modelId);
  const statusLabel = isAiReady
    ? `${activeKey?.label ?? 'Saved key'} ready`
    : activeKey
      ? 'Key needs secret or model'
      : 'No AI key configured (Demo works offline)';

  return (
    <main className="min-h-screen px-4 py-6">
      <AiStudioPanel
        llm={llm}
        library={library}
        isAiReady={isAiReady}
        aiStatusLabel={statusLabel}
        modelLabel={modelId || undefined}
        onOpenKeyPicker={() => setKeyPickerOpen(true)}
        onOpenModelPicker={() => setModelPickerOpen(true)}
        mapError={(err) => mapStudioError(err).friendlyMessage}
      />

      <KeyPickerSheet
        open={keyPickerOpen}
        keys={keys}
        missingSecrets={missingSecrets}
        activeKeyId={activeKey?.id ?? null}
        onSelect={(k) => {
          void setActiveKey(k.id);
          setKeyPickerOpen(false);
        }}
        onAddKey={() => {
          setKeyPickerOpen(false);
          setAddKeyOpen(true);
        }}
        onClose={() => setKeyPickerOpen(false)}
      />

      <ModelPickerSheet
        open={modelPickerOpen}
        savedKey={activeKey}
        selectedModelId={modelId}
        onSelect={(id) => {
          void setActiveModel(id);
          setModelPickerOpen(false);
        }}
        onClose={() => setModelPickerOpen(false)}
      />

      <AddKeyFlow
        open={addKeyOpen}
        onSaved={() => {
          setAddKeyOpen(false);
          void hydrate();
        }}
        onClose={() => setAddKeyOpen(false)}
      />
    </main>
  );
}
