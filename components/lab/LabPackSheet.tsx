'use client';

import React, { useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  Package,
  Upload,
  X,
} from 'lucide-react';
import {
  ANIM_PACK_EXPORT_FILENAME,
  PACK_EXPORT_FILENAME,
  PROP_PACK_EXPORT_FILENAME,
  WORLD_PACK_EXPORT_FILENAME,
  exportAnimationsPack,
  exportCharactersPack,
  exportPropsPack,
  exportWorldsPack,
  parseAndValidateAnimationsPack,
  parseAndValidateCharactersPack,
  parseAndValidatePropsPack,
  parseAndValidateWorldsPack,
  serializeAnimationsPack,
  serializeCharactersPack,
  serializePropsPack,
  serializeWorldsPack,
  type PackItemError,
} from '@/lib/lab/pack';
import {
  importCustomAnimClipsToStore,
  importCustomCharactersToStore,
  importUserPropsToStore,
  importUserWorldsToStore,
} from '@/lib/lab/hydrate';
import { listAnimClips, listCharacters, listProps, listWorlds } from '@/lib/shortkit/library';

export interface LabPackSheetProps {
  open: boolean;
  onClose: () => void;
  onChanged?: () => void;
  defaultKind?: 'characters' | 'animations' | 'props' | 'worlds';
}

interface UnifiedImportSummary {
  ok: boolean;
  fatalError?: string;
  total: number;
  skipped: PackItemError[];
}

export function LabPackSheet({
  open,
  onClose,
  onChanged,
  defaultKind = 'characters',
}: LabPackSheetProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [kind, setKind] = useState<'characters' | 'animations' | 'props' | 'worlds'>(defaultKind);
  const [includeBuiltin, setIncludeBuiltin] = useState(false);
  const [exportNote, setExportNote] = useState<string | null>(null);
  const [importResult, setImportResult] = useState<UnifiedImportSummary | null>(null);
  const [importedCount, setImportedCount] = useState<number>(0);
  const [busy, setBusy] = useState(false);

  if (!open) return null;

  const isAnim = kind === 'animations';
  const isProps = kind === 'props';
  const isWorlds = kind === 'worlds';
  const filename = isAnim
    ? ANIM_PACK_EXPORT_FILENAME
    : isProps
      ? PROP_PACK_EXPORT_FILENAME
      : isWorlds
        ? WORLD_PACK_EXPORT_FILENAME
        : PACK_EXPORT_FILENAME;

  const switchKind = (next: 'characters' | 'animations' | 'props' | 'worlds') => {
    setKind(next);
    setExportNote(null);
    setImportResult(null);
    setImportedCount(0);
  };

  const handleExport = () => {
    const json = isAnim
      ? serializeAnimationsPack(exportAnimationsPack(listAnimClips(), { includeBuiltin }))
      : isProps
        ? serializePropsPack(exportPropsPack(listProps(), { includeBuiltin }))
        : isWorlds
          ? serializeWorldsPack(exportWorldsPack(listWorlds(), { includeBuiltin }))
          : serializeCharactersPack(exportCharactersPack(listCharacters(), { includeBuiltin }));
    const count = isAnim
      ? exportAnimationsPack(listAnimClips(), { includeBuiltin }).items.length
      : isProps
        ? exportPropsPack(listProps(), { includeBuiltin }).items.length
        : isWorlds
          ? exportWorldsPack(listWorlds(), { includeBuiltin }).items.length
          : exportCharactersPack(listCharacters(), { includeBuiltin }).items.length;

    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    const noun = isAnim ? 'clip' : isProps ? 'prop' : isWorlds ? 'world' : 'character';
    setExportNote(`Exported ${count} ${noun}${count === 1 ? '' : 's'}.`);
  };

  const handleFilePicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setBusy(true);
    setExportNote(null);
    setImportResult(null);
    setImportedCount(0);

    try {
      const text = await file.text();
      if (isAnim) {
        const current = listAnimClips();
        const builtinIds = new Set(current.filter((c) => c.source === 'builtin').map((c) => c.id));
        const existingCustomIds = new Set(
          current.filter((c) => c.source === 'custom').map((c) => c.id)
        );
        const res = parseAndValidateAnimationsPack(text, {
          builtinIds,
          existingCustomIds,
          fileSizeBytes: file.size,
        });
        setImportResult({
          ok: res.ok,
          fatalError: res.fatalError,
          total: res.total,
          skipped: res.skipped,
        });
        if (res.ok && res.valid.length > 0) {
          const added = await importCustomAnimClipsToStore(res.valid);
          setImportedCount(added.length);
          onChanged?.();
        }
      } else if (isProps) {
        const current = listProps();
        const builtinIds = new Set(current.filter((p) => p.source === 'builtin').map((p) => p.id));
        const existingUserIds = new Set(
          current.filter((p) => p.source !== 'builtin').map((p) => p.id)
        );
        const res = parseAndValidatePropsPack(text, {
          builtinIds,
          existingUserIds,
          fileSizeBytes: file.size,
        });
        setImportResult({
          ok: res.ok,
          fatalError: res.fatalError,
          total: res.total,
          skipped: res.skipped,
        });
        if (res.ok && res.valid.length > 0) {
          const added = await importUserPropsToStore(res.valid);
          setImportedCount(added.length);
          onChanged?.();
        }
      } else if (isWorlds) {
        const current = listWorlds();
        const builtinIds = new Set(current.filter((w) => w.source === 'builtin').map((w) => w.id));
        const existingUserIds = new Set(
          current.filter((w) => w.source !== 'builtin').map((w) => w.id)
        );
        const res = parseAndValidateWorldsPack(text, {
          builtinIds,
          existingUserIds,
          fileSizeBytes: file.size,
        });
        setImportResult({
          ok: res.ok,
          fatalError: res.fatalError,
          total: res.total,
          skipped: res.skipped,
        });
        if (res.ok && res.valid.length > 0) {
          const added = await importUserWorldsToStore(res.valid);
          setImportedCount(added.length);
          onChanged?.();
        }
      } else {
        const current = listCharacters();
        const builtinIds = new Set(current.filter((c) => c.source === 'builtin').map((c) => c.id));
        const existingCustomIds = new Set(
          current.filter((c) => c.source === 'custom').map((c) => c.id)
        );
        const res = parseAndValidateCharactersPack(text, {
          builtinIds,
          existingCustomIds,
          fileSizeBytes: file.size,
        });
        setImportResult({
          ok: res.ok,
          fatalError: res.fatalError,
          total: res.total,
          skipped: res.skipped,
        });
        if (res.ok && res.valid.length > 0) {
          const added = await importCustomCharactersToStore(res.valid);
          setImportedCount(added.length);
          onChanged?.();
        }
      }
    } catch {
      setImportResult({
        ok: false,
        fatalError: 'Could not read the selected file.',
        total: 0,
        skipped: [],
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-xs p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Library pack"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-t-[24px] sm:rounded-[24px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-5 space-y-4 max-h-[85vh] overflow-y-auto pb-[calc(1.25rem+env(safe-area-inset-bottom))]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] flex items-center justify-center shrink-0">
              <Package className="w-4 h-4 text-[var(--jx-accent)]" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-display font-bold text-[var(--jx-text)] leading-[1.3]">
                Library pack
              </h2>
              <p className="text-xs text-[var(--jx-text-2)]">
                Export or import JSON packs (max 2 MB, 200 items).
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close library pack menu"
            className="min-w-[44px] min-h-[44px] rounded-xl bg-[var(--jx-surface-2)] flex items-center justify-center text-[var(--jx-text-2)] hover:text-[var(--jx-text)] shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-4 gap-1 rounded-xl bg-[var(--jx-surface-2)] p-1 border border-[var(--jx-border)]">
          {(['characters', 'animations', 'props', 'worlds'] as const).map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => switchKind(k)}
              className={`min-h-[40px] rounded-lg text-[11px] font-semibold capitalize transition-colors ${
                kind === k
                  ? 'jexra-gradient'
                  : 'text-[var(--jx-text-2)] hover:text-[var(--jx-text)]'
              }`}
            >
              {k}
            </button>
          ))}
        </div>

        {/* Export */}
        <section className="rounded-2xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-4 space-y-3">
          <div className="space-y-0.5">
            <h3 className="text-sm font-semibold text-[var(--jx-text)]">Export pack</h3>
            <p className="text-xs text-[var(--jx-text-2)] leading-[1.5]">
              Downloads <span className="font-mono text-[11px]">{filename}</span>.
            </p>
          </div>
          <label className="flex items-center gap-2.5 min-h-[44px] cursor-pointer text-xs text-[var(--jx-text)]">
            <input
              type="checkbox"
              checked={includeBuiltin}
              onChange={(e) => setIncludeBuiltin(e.target.checked)}
              className="w-4 h-4 rounded accent-[var(--jx-accent)]"
            />
            <span>Include built-in {isAnim ? 'clips' : isProps ? 'props' : isWorlds ? 'worlds' : 'characters'}</span>
          </label>
          <button
            type="button"
            onClick={handleExport}
            className="w-full min-h-[44px] px-4 rounded-xl jexra-gradient text-sm font-semibold flex items-center justify-center gap-2"
          >
            <Download className="w-4 h-4" />
            <span>Download JSON pack</span>
          </button>
          {exportNote && (
            <p className="text-xs text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              <span>{exportNote}</span>
            </p>
          )}
        </section>

        {/* Import */}
        <section className="rounded-2xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-4 space-y-3">
          <div className="space-y-0.5">
            <h3 className="text-sm font-semibold text-[var(--jx-text)]">Import pack</h3>
            <p className="text-xs text-[var(--jx-text-2)] leading-[1.5]">
              Validates every {isAnim ? 'clip' : isProps ? 'prop' : isWorlds ? 'world' : 'character'}. Built-in and duplicate IDs are skipped safely.
            </p>
          </div>
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            onChange={(e) => void handleFilePicked(e)}
            className="hidden"
          />
          <button
            type="button"
            disabled={busy}
            onClick={() => fileInputRef.current?.click()}
            className="w-full min-h-[44px] px-4 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-sm font-semibold text-[var(--jx-text)] flex items-center justify-center gap-2 hover:border-[var(--jx-accent)]/50 disabled:opacity-60"
          >
            <Upload className="w-4 h-4" />
            <span>{busy ? 'Validating...' : 'Choose pack file'}</span>
          </button>

          {importResult && !importResult.ok && (
            <div className="rounded-xl bg-rose-500/10 border border-rose-500/25 p-3 text-xs text-rose-600 dark:text-rose-400 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{importResult.fatalError}</span>
            </div>
          )}

          {importResult && importResult.ok && (
            <div className="space-y-2">
              <div className="rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] p-3 text-xs space-y-1">
                <p className="font-semibold text-[var(--jx-text)]">
                  Imported {importedCount} of {importResult.total} item
                  {importResult.total === 1 ? '' : 's'}
                </p>
                {importResult.skipped.length > 0 && (
                  <p className="text-[var(--jx-text-2)]">
                    Skipped {importResult.skipped.length} item
                    {importResult.skipped.length === 1 ? '' : 's'}.
                  </p>
                )}
              </div>

              {importResult.skipped.length > 0 && (
                <ul className="max-h-36 overflow-y-auto space-y-1.5 text-[11px] text-[var(--jx-text-2)]">
                  {importResult.skipped.map((err, idx) => (
                    <li
                      key={`${err.index}-${err.id ?? idx}`}
                      className="rounded-lg bg-[var(--jx-surface)] border border-[var(--jx-border)] px-2.5 py-1.5 leading-[1.45]"
                    >
                      <span className="font-semibold text-[var(--jx-text)]">
                        #{err.index + 1}
                        {err.id ? ` (${err.id})` : ''}:
                      </span>{' '}
                      {err.message}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
