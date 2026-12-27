'use client';

import { useRef, useState } from 'react';
import { ChevronRight, Layers, Sparkles, Upload } from 'lucide-react';
import { ConfirmBottomSheet } from '@/components/settings/SettingsPrimitives';
import { parsePackFile, serializePackFile, suggestPackFileName } from '@/lib/packs/file';
import { CORE_KNOWN_MODULE_IDS } from '@/lib/packs/lint';
import { usePacksStore } from '@/lib/packs/usePacksStore';
import type { PackV1, StoredPack } from '@/lib/packs/types';
import { useAppStore } from '@/store/useAppStore';
import { PackDetailSheet } from './PackDetailSheet';
import { PackImportSheet } from './PackImportSheet';
import { TrainPackSheet } from './TrainPackSheet';

function badgeLabel(origin: StoredPack['origin']): string {
  if (origin === 'builtin') return 'Built-in';
  if (origin === 'imported') return 'Imported';
  if (origin === 'trained') return 'Trained';
  return 'Yours';
}

function formatMetaLine(pack: PackV1): string {
  const parts: string[] = [];
  if (pack.defaults.durationSec) parts.push(`${pack.defaults.durationSec}s`);
  if (pack.defaults.pacing) parts.push(`${pack.defaults.pacing} pace`);
  return parts.join(' · ') || 'Flexible length & pace';
}

export function VideoTypesScreen() {
  const packs = usePacksStore((s) => s.packs);
  const userPacks = usePacksStore((s) => s.userPacks);
  const savePack = usePacksStore((s) => s.save);
  const removePack = usePacksStore((s) => s.remove);
  const duplicatePack = usePacksStore((s) => s.duplicate);
  const importFile = usePacksStore((s) => s.importFile);
  const addToast = useAppStore((s) => s.addToast);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<StoredPack | null>(null);
  const [trainOpen, setTrainOpen] = useState(false);
  const [importPreview, setImportPreview] = useState<{
    rawText: string;
    pack: PackV1;
    warnings: string[];
  } | null>(null);

  const selectedStored = selectedId
    ? packs.find((item) => item.pack.id === selectedId) ?? null
    : null;

  const builtinPacks = packs.filter((item) => item.origin === 'builtin');

  const handleExport = (pack: PackV1) => {
    try {
      const json = serializePackFile(pack);
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = suggestPackFileName(pack);
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      addToast({ type: 'success', title: 'Pack exported' });
    } catch {
      addToast({ type: 'error', title: 'Could not export pack' });
    }
  };

  const handleDuplicate = (id: string) => {
    const res = duplicatePack(id);
    if (!res.ok) {
      addToast({ type: 'error', title: 'Could not duplicate', message: res.error });
      return;
    }
    setSelectedId(res.stored.pack.id);
    addToast({ type: 'success', title: `Duplicated as "${res.stored.pack.name}"` });
  };

  const handleSaveEdit = (pack: PackV1) => {
    const res = savePack(pack);
    if (!res.ok) {
      return { ok: false, error: res.error, errors: res.errors };
    }
    addToast({ type: 'success', title: 'Video type saved' });
    return { ok: true };
  };

  const handleConfirmDelete = () => {
    if (!deleteTarget) return;
    const id = deleteTarget.pack.id;
    const name = deleteTarget.pack.name;
    setDeleteTarget(null);
    const res = removePack(id);
    if (!res.ok) {
      addToast({ type: 'error', title: 'Could not delete', message: res.error });
      return;
    }
    if (selectedId === id) setSelectedId(null);
    addToast({ type: 'info', title: `Deleted "${name}"` });
  };

  const handlePickImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    try {
      const text = await file.text();
      const parsed = parsePackFile(text, CORE_KNOWN_MODULE_IDS);
      if (!parsed.ok) {
        addToast({
          type: 'error',
          title: 'Could not import pack file',
          message: parsed.details[0] || 'The file is not a valid JEXRA pack.',
        });
        return;
      }
      setImportPreview({ rawText: text, pack: parsed.pack, warnings: parsed.warnings });
    } catch {
      addToast({ type: 'error', title: 'Could not read pack file' });
    }
  };

  const handleConfirmImport = (mode: 'fail' | 'replace' | 'keep_both') => {
    if (!importPreview) return;
    const res = importFile(importPreview.rawText, { onCollision: mode });
    if (!res.ok) {
      addToast({ type: 'error', title: 'Import failed', message: res.error });
      return;
    }
    setImportPreview(null);
    setSelectedId(res.stored.pack.id);
    addToast({ type: 'success', title: `Installed "${res.stored.pack.name}"` });
  };

  const collisionKind: 'none' | 'builtin' | 'user' = (() => {
    if (!importPreview) return 'none';
    const existing = packs.find((p) => p.pack.id === importPreview.pack.id);
    if (!existing) return 'none';
    return existing.origin === 'builtin' ? 'builtin' : 'user';
  })();

  const renderCard = (item: StoredPack) => (
    <button
      key={item.pack.id}
      type="button"
      onClick={() => setSelectedId(item.pack.id)}
      className="w-full rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 text-left hover:bg-[var(--jx-surface-2)]/60 active:scale-[0.99] transition-transform duration-100 flex items-center justify-between gap-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
    >
      <div className="flex items-start gap-3 min-w-0 flex-1">
        <div className="w-9 h-9 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] flex items-center justify-center shrink-0 mt-0.5">
          <Layers className="w-4 h-4 text-[var(--jx-accent)]" />
        </div>
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold text-[var(--jx-text)] truncate">
              {item.pack.name}
            </span>
            <span className="px-2 py-0.5 rounded-md bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[10px] font-semibold text-[var(--jx-text-2)] shrink-0">
              {badgeLabel(item.origin)}
            </span>
          </div>
          {item.pack.summary && (
            <p className="text-xs text-[var(--jx-text-2)] leading-[1.45] line-clamp-2">
              {item.pack.summary}
            </p>
          )}
          <p className="text-[11px] font-mono text-[var(--jx-text-3)]">
            {formatMetaLine(item.pack)}
          </p>
        </div>
      </div>
      <ChevronRight className="w-4 h-4 text-[var(--jx-text-3)] shrink-0" />
    </button>
  );

  return (
    <div className="space-y-5">
      <button
        type="button"
        onClick={() => setTrainOpen(true)}
        className="w-full min-h-[48px] px-4 rounded-2xl jexra-gradient text-sm font-bold inline-flex items-center justify-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
      >
        <Sparkles className="w-4 h-4" />
        <span>Train a new video type</span>
      </button>

      <div className="flex items-center justify-between gap-3">
        <p className="text-xs text-[var(--jx-text-2)] leading-relaxed">
          Video types guide how the AI plans and directs your video. Stored on this device only.
        </p>
        <input
          ref={fileInputRef}
          type="file"
          accept=".json,application/json"
          className="hidden"
          onChange={(e) => void handlePickImportFile(e)}
        />
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="min-h-[42px] px-3.5 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] inline-flex items-center gap-1.5 shrink-0"
        >
          <Upload className="w-3.5 h-3.5 text-[var(--jx-accent)]" />
          <span>Import</span>
        </button>
      </div>

      <section className="space-y-2.5">
        <h2 className="px-1 text-[11px] font-semibold tracking-wider uppercase text-[var(--jx-text-3)]">
          Built-in
        </h2>
        <div className="space-y-2.5">{builtinPacks.map(renderCard)}</div>
      </section>

      <section className="space-y-2.5">
        <h2 className="px-1 text-[11px] font-semibold tracking-wider uppercase text-[var(--jx-text-3)]">
          Your video types
        </h2>
        {userPacks.length === 0 ? (
          <div className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 text-xs text-[var(--jx-text-2)] leading-relaxed">
            No custom video types yet. Train one above, import a file, or duplicate a built-in type.
          </div>
        ) : (
          <div className="space-y-2.5">{userPacks.map(renderCard)}</div>
        )}
      </section>

      <TrainPackSheet
        open={trainOpen}
        onClose={() => setTrainOpen(false)}
      />

      <PackDetailSheet
        open={Boolean(selectedStored)}
        storedPack={selectedStored}
        onClose={() => setSelectedId(null)}
        onDuplicate={handleDuplicate}
        onExport={handleExport}
        onSaveEdit={handleSaveEdit}
        onRequestDelete={(target) => setDeleteTarget(target)}
      />

      <PackImportSheet
        open={Boolean(importPreview)}
        pack={importPreview?.pack ?? null}
        warnings={importPreview?.warnings ?? []}
        collisionKind={collisionKind}
        onInstall={handleConfirmImport}
        onClose={() => setImportPreview(null)}
      />

      <ConfirmBottomSheet
        open={Boolean(deleteTarget)}
        title={deleteTarget ? `Delete "${deleteTarget.pack.name}"?` : 'Delete video type?'}
        description="Projects already planned with this video type keep their own snapshot and will not break."
        confirmLabel="Delete"
        destructive
        onCancel={() => setDeleteTarget(null)}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
}
