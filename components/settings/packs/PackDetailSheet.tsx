'use client';

import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, Copy, Download, Pencil, Trash2, X } from 'lucide-react';
import { composeDirectorSections, composePlanGuides } from '@/lib/packs/compose';
import type { PackV1, StoredPack } from '@/lib/packs/types';
import { PackEditorForm } from './PackEditorForm';

interface PackDetailSheetProps {
  open: boolean;
  storedPack: StoredPack | null;
  onClose: () => void;
  onDuplicate: (id: string) => void;
  onExport: (pack: PackV1) => void;
  onSaveEdit: (pack: PackV1) => { ok: boolean; error?: string; errors?: string[] };
  onRequestDelete: (stored: StoredPack) => void;
}

function originLabel(origin: StoredPack['origin']): string {
  if (origin === 'builtin') return 'Built-in';
  if (origin === 'imported') return 'Imported';
  if (origin === 'trained') return 'Trained';
  return 'Yours';
}

export function PackDetailSheet({
  open,
  storedPack,
  onClose,
  onDuplicate,
  onExport,
  onSaveEdit,
  onRequestDelete,
}: PackDetailSheetProps) {
  const [editing, setEditing] = useState(false);
  const [showPrompt, setShowPrompt] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const packId = storedPack?.pack.id ?? null;
  useEffect(() => {
    Promise.resolve().then(() => {
      setEditing(false);
      setShowPrompt(false);
    });
  }, [packId, open]);

  const composed = useMemo(() => {
    if (!storedPack) return { planGuides: [], directorSections: [] };
    return {
      planGuides: composePlanGuides(storedPack.pack),
      directorSections: composeDirectorSections(storedPack.pack),
    };
  }, [storedPack]);

  if (!open || !storedPack) return null;

  const { pack, origin } = storedPack;
  const isBuiltin = origin === 'builtin';

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={pack.name}
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg max-h-[88vh] flex flex-col rounded-t-[24px] sm:rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] overflow-hidden"
        style={{ paddingBottom: 'max(16px, env(safe-area-inset-bottom))' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="shrink-0 px-5 pt-4 pb-3 border-b border-[var(--jx-border)] flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-display font-bold text-[var(--jx-text)] truncate">
                {editing ? `Edit ${pack.name}` : pack.name}
              </h2>
              <span className="px-2 py-0.5 rounded-md bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[10px] font-semibold text-[var(--jx-text-2)]">
                {originLabel(origin)}
              </span>
            </div>
            <p className="text-xs text-[var(--jx-text-3)] font-mono mt-0.5">
              {pack.id} · rev {pack.rev}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="min-w-[40px] min-h-[40px] -mt-1 -mr-1 rounded-xl flex items-center justify-center text-[var(--jx-text-3)] hover:text-[var(--jx-text)] shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto overscroll-contain p-5 space-y-4">
          {editing ? (
            <PackEditorForm
              initialPack={pack}
              onCancel={() => setEditing(false)}
              onSave={(updated) => {
                const res = onSaveEdit(updated);
                if (res.ok) setEditing(false);
                return res;
              }}
            />
          ) : (
            <>
              {pack.summary && (
                <p className="text-sm text-[var(--jx-text)] leading-relaxed">{pack.summary}</p>
              )}

              {pack.whenToUse && (
                <div className="space-y-1">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--jx-text-3)]">
                    When to use
                  </p>
                  <p className="text-xs text-[var(--jx-text-2)] leading-relaxed">
                    {pack.whenToUse}
                  </p>
                </div>
              )}

              <div className="grid grid-cols-2 gap-2.5">
                <div className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-[var(--jx-text-3)]">
                    Default length
                  </p>
                  <p className="text-sm font-mono text-[var(--jx-text)] mt-0.5">
                    {pack.defaults.durationSec ? `${pack.defaults.durationSec}s` : 'None'}
                  </p>
                </div>
                <div className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-[var(--jx-text-3)]">
                    Default pacing
                  </p>
                  <p className="text-sm capitalize text-[var(--jx-text)] mt-0.5">
                    {pack.defaults.pacing || 'None'}
                  </p>
                </div>
              </div>

              {pack.defaults.palette.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--jx-text-3)]">
                    Palette
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {pack.defaults.palette.map((hex, i) => (
                      <div
                        key={`${hex}-${i}`}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[var(--jx-surface-2)] border border-[var(--jx-border)]"
                      >
                        <span
                          className="w-3.5 h-3.5 rounded-sm border border-[var(--jx-border)] shrink-0"
                          style={{ backgroundColor: hex }}
                        />
                        <span className="text-[11px] font-mono text-[var(--jx-text-2)]">{hex}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {pack.plan.structure.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--jx-text-3)]">
                    Structure
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {pack.plan.structure.map((s) => (
                      <span
                        key={s.role}
                        className="px-2.5 py-1 rounded-lg bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs text-[var(--jx-text-2)]"
                      >
                        {s.role} <span className="font-mono text-[var(--jx-text)]">{s.share}%</span>
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {pack.director.avoid.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--jx-text-3)]">
                    Avoid
                  </p>
                  <ul className="list-disc pl-4 text-xs text-[var(--jx-text-2)] space-y-0.5">
                    {pack.director.avoid.map((a) => (
                      <li key={a}>{a}</li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Collapsible AI preview */}
              <div className="rounded-xl border border-[var(--jx-border)] bg-[var(--jx-surface-2)] overflow-hidden">
                <button
                  type="button"
                  onClick={() => setShowPrompt((v) => !v)}
                  aria-expanded={showPrompt}
                  className="w-full min-h-[44px] px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs font-semibold text-[var(--jx-text)]"
                >
                  <span>Show what the AI sees</span>
                  {showPrompt ? (
                    <ChevronUp className="w-4 h-4 text-[var(--jx-text-3)]" />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-[var(--jx-text-3)]" />
                  )}
                </button>
                {showPrompt && (
                  <div className="px-3.5 pb-3.5 pt-1 border-t border-[var(--jx-border)] space-y-3 text-[11px] font-mono text-[var(--jx-text-2)] whitespace-pre-wrap break-words">
                    <div className="space-y-1.5">
                      <p className="text-[10px] font-sans font-semibold uppercase tracking-wider text-[var(--jx-text-3)]">
                        Planner guides ({composed.planGuides.length})
                      </p>
                      {composed.planGuides.length === 0 ? (
                        <p className="text-[var(--jx-text-3)]">(none)</p>
                      ) : (
                        composed.planGuides.map((g, idx) => (
                          <div key={idx} className="rounded-lg bg-[var(--jx-surface)] border border-[var(--jx-border)] p-2.5">
                            {g}
                          </div>
                        ))
                      )}
                    </div>
                    <div className="space-y-1.5">
                      <p className="text-[10px] font-sans font-semibold uppercase tracking-wider text-[var(--jx-text-3)]">
                        Director sections ({composed.directorSections.length})
                      </p>
                      {composed.directorSections.length === 0 ? (
                        <p className="text-[var(--jx-text-3)]">(none)</p>
                      ) : (
                        composed.directorSections.map((s, idx) => (
                          <div key={idx} className="rounded-lg bg-[var(--jx-surface)] border border-[var(--jx-border)] p-2.5">
                            {s}
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Actions */}
              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => onDuplicate(pack.id)}
                  className="flex-1 min-h-[44px] min-w-[110px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] inline-flex items-center justify-center gap-1.5"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>Duplicate</span>
                </button>
                <button
                  type="button"
                  onClick={() => onExport(pack)}
                  className="flex-1 min-h-[44px] min-w-[100px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] inline-flex items-center justify-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Export</span>
                </button>
                {!isBuiltin && (
                  <>
                    <button
                      type="button"
                      onClick={() => setEditing(true)}
                      className="flex-1 min-h-[44px] min-w-[90px] px-3 rounded-xl jexra-gradient text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      <span>Edit</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onRequestDelete(storedPack)}
                      className="flex-1 min-h-[44px] min-w-[90px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-rose-500 dark:text-rose-400 inline-flex items-center justify-center gap-1.5"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Delete</span>
                    </button>
                  </>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
