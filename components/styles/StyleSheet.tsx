'use client';

import { useEffect, useRef, useState } from 'react';
import { AlertCircle, Check, Palette, Plus, Trash2, X } from 'lucide-react';
import {
  parseAndValidateStyleCardJson,
  STYLE_CARD_MAX_FILE_BYTES,
  type StyleCard,
} from '@/lib/styles';
import { useAppStore } from '@/store/useAppStore';

interface StyleSheetProps {
  open: boolean;
  selectedStyleId: string | null;
  onSelectStyle: (styleId: string | null) => void;
  onClose: () => void;
}

export function StyleSheet({
  open,
  selectedStyleId,
  onSelectStyle,
  onClose,
}: StyleSheetProps) {
  const styles = useAppStore((s) => s.styles);
  const stylesLoading = useAppStore((s) => s.stylesLoading);
  const importStyleCard = useAppStore((s) => s.importStyleCard);
  const deleteStyle = useAppStore((s) => s.deleteStyle);
  const addToast = useAppStore((s) => s.addToast);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [importErrors, setImportErrors] = useState<string[]>([]);
  const [pendingReplace, setPendingReplace] = useState<{
    incoming: StyleCard;
    existingName: string;
  } | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const commitStyleImport = async (style: StyleCard, isReplacement: boolean) => {
    setImporting(true);
    try {
      const saved = await importStyleCard(style);
      setImportErrors([]);
      setPendingReplace(null);
      onSelectStyle(saved.id);
      addToast({
        type: 'success',
        title: isReplacement ? 'স্টাইল আপডেট হয়েছে' : 'স্টাইল যোগ হয়েছে',
        message: saved.name,
      });
    } catch {
      setImportErrors(['স্টাইলটি ডিভাইসে সংরক্ষণ করা যায়নি। অনুগ্রহ করে আবার চেষ্টা করুন।']);
    } finally {
      setImporting(false);
    }
  };

  const handleFilePicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setImportErrors([]);
    setPendingReplace(null);
    setConfirmDeleteId(null);

    const lowerName = file.name.toLowerCase();
    if (!lowerName.endsWith('.json') && file.type !== 'application/json') {
      setImportErrors(['অনুগ্রহ করে একটি .json স্টাইল কার্ড ফাইল নির্বাচন করুন।']);
      return;
    }

    if (file.size > STYLE_CARD_MAX_FILE_BYTES) {
      setImportErrors([
        'ফাইলের আকার খুব বড়। স্টাইল কার্ড JSON ফাইল ৬৪ কিলোবাইটের মধ্যে হতে হবে।',
      ]);
      return;
    }

    let rawText = '';
    try {
      rawText = await file.text();
    } catch {
      setImportErrors(['ফাইলটি পড়া যায়নি। অনুগ্রহ করে অন্য একটি JSON ফাইল চেষ্টা করুন।']);
      return;
    }

    const validation = parseAndValidateStyleCardJson(rawText);
    if (!validation.ok) {
      setImportErrors(validation.errors);
      return;
    }

    const existing = styles.find((s) => s.id === validation.style.id);
    if (existing) {
      setPendingReplace({
        incoming: validation.style,
        existingName: existing.name,
      });
      return;
    }

    await commitStyleImport(validation.style, false);
  };

  const handleDelete = async (id: string) => {
    setBusyId(id);
    await deleteStyle(id);
    setBusyId(null);
    setConfirmDeleteId(null);
    addToast({ type: 'info', title: 'স্টাইল মুছে ফেলা হয়েছে' });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-xs p-0 sm:p-4 transition-opacity duration-200 ease-out motion-reduce:transition-none"
      role="dialog"
      aria-modal="true"
      aria-label="Choose a Style"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg max-h-[90vh] rounded-t-[24px] sm:rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] flex flex-col overflow-hidden shadow-2xl transition-transform duration-200 ease-out motion-reduce:transition-none"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Drag handle */}
        <div className="pt-2.5 pb-1 flex justify-center sm:hidden shrink-0">
          <div className="w-10 h-1 rounded-full bg-[var(--jx-border)]" />
        </div>

        {/* Header */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-[var(--jx-border)] flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-[var(--jx-text)] truncate">
              Style
            </h2>
            <p className="text-[11px] text-[var(--jx-text-3)] mt-0.5 truncate">
              স্টাইল কার্ড এই ডিভাইসে সংরক্ষিত থাকে।
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close Style sheet"
            className="min-w-[44px] min-h-[44px] -mr-2 rounded-xl flex items-center justify-center text-[var(--jx-text-2)] hover:text-[var(--jx-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F5C451] transition-colors duration-200 ease-out motion-reduce:transition-none shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto overscroll-contain p-4 space-y-2.5">
          {/* Validation Errors (Bengali list) */}
          {importErrors.length > 0 && (
            <div
              role="alert"
              className="rounded-xl border border-rose-500/35 bg-rose-500/10 p-3 space-y-2"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-rose-500 dark:text-rose-400">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>স্টাইল JSON যাচাই করা যায়নি</span>
                </div>
                <button
                  type="button"
                  onClick={() => setImportErrors([])}
                  aria-label="Dismiss validation errors"
                  className="text-[var(--jx-text-3)] hover:text-[var(--jx-text)] p-1"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <ul className="list-disc pl-5 space-y-1 text-xs text-rose-600 dark:text-rose-300 leading-relaxed">
                {importErrors.map((err, idx) => (
                  <li key={idx}>{err}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Replace Existing Confirmation */}
          {pendingReplace && (
            <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 space-y-2.5">
              <p className="text-xs text-[var(--jx-text)] leading-relaxed">
                <span className="font-mono text-[11px]">{pendingReplace.incoming.id}</span>{' '}
                আইডির স্টাইল (&ldquo;{pendingReplace.existingName}&rdquo;) আগে থেকেই আছে।
                নতুন &ldquo;{pendingReplace.incoming.name}&rdquo; দিয়ে কি প্রতিস্থাপন করবেন?
              </p>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={importing}
                  onClick={() => setPendingReplace(null)}
                  className="min-h-[40px] px-3.5 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text)]"
                >
                  বাতিল
                </button>
                <button
                  type="button"
                  disabled={importing}
                  onClick={() => void commitStyleImport(pendingReplace.incoming, true)}
                  className="min-h-[40px] px-4 rounded-xl jexra-gradient text-xs font-semibold"
                >
                  {importing ? 'সংরক্ষণ হচ্ছে...' : 'প্রতিস্থাপন করুন'}
                </button>
              </div>
            </div>
          )}

          {/* Default Auto Option */}
          <button
            type="button"
            onClick={() => {
              onSelectStyle(null);
              onClose();
            }}
            className={`w-full min-h-[52px] rounded-xl border p-3.5 text-left flex items-center justify-between gap-3 transition-colors duration-200 ease-out motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F5C451] ${
              !selectedStyleId
                ? 'bg-[var(--jx-surface-2)] border-[var(--jx-accent)]/50'
                : 'bg-[var(--jx-surface)] border-[var(--jx-border)] hover:bg-[var(--jx-surface-2)]/60'
            }`}
          >
            <div className="min-w-0">
              <p className="text-sm font-medium text-[var(--jx-text)]">
                Auto (কোনো স্টাইল নয়)
              </p>
              <p className="text-xs text-[var(--jx-text-3)] leading-[1.6] mt-0.5">
                স্বাভাবিক ডিফল্ট স্টাইল ও লেআউট ব্যবহার করে ভিডিও তৈরি হবে
              </p>
            </div>
            {!selectedStyleId && (
              <Check className="w-4 h-4 text-[var(--jx-accent)] shrink-0" />
            )}
          </button>

          {/* Imported Styles List / Empty State */}
          {stylesLoading && styles.length === 0 ? (
            <div className="space-y-2 pt-1">
              <div className="h-16 rounded-xl bg-[var(--jx-surface-2)] animate-pulse" />
            </div>
          ) : styles.length === 0 ? (
            <div className="rounded-2xl bg-[var(--jx-surface-2)]/70 border border-[var(--jx-border)] p-6 text-center space-y-2.5 mt-2">
              <div className="w-10 h-10 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] flex items-center justify-center mx-auto">
                <Palette className="w-4 h-4 text-[var(--jx-accent)]" />
              </div>
              <p className="text-sm font-semibold text-[var(--jx-text)]">
                কোনো স্টাইল যোগ করা হয়নি
              </p>
              <p className="text-xs text-[var(--jx-text-3)] leading-[1.6] max-w-xs mx-auto">
                নিচের বাটন থেকে আপনার .json স্টাইল কার্ড ফাইল যোগ করুন।
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              {styles.map((style) => {
                const isSelected = selectedStyleId === style.id;
                const isConfirming = confirmDeleteId === style.id;
                const isBusy = busyId === style.id;

                return (
                  <div
                    key={style.id}
                    className={`rounded-xl border p-3 transition-colors duration-200 ease-out motion-reduce:transition-none ${
                      isSelected
                        ? 'bg-[var(--jx-surface-2)] border-[var(--jx-accent)]/50'
                        : 'bg-[var(--jx-surface)] border-[var(--jx-border)]'
                    }`}
                  >
                    <div className="flex items-start gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          onSelectStyle(style.id);
                          onClose();
                        }}
                        className="flex-1 min-w-0 min-h-[44px] text-left rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F5C451]"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="text-sm font-semibold text-[var(--jx-text)] leading-[1.5] truncate">
                            {style.name}
                          </span>
                          {isSelected && (
                            <Check className="w-4 h-4 text-[var(--jx-accent)] shrink-0" />
                          )}
                        </div>
                        <p className="text-xs text-[var(--jx-text-3)] leading-[1.5] line-clamp-2 mt-0.5">
                          {style.description}
                        </p>
                      </button>

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          setConfirmDeleteId((prev) =>
                            prev === style.id ? null : style.id
                          )
                        }
                        aria-label={`Delete ${style.name}`}
                        title="Delete"
                        className="min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center text-[var(--jx-text-3)] hover:text-rose-500 disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F5C451] transition-colors duration-200 ease-out motion-reduce:transition-none shrink-0"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>

                    {isConfirming && (
                      <div className="mt-2.5 pt-2.5 border-t border-rose-500/20 flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs text-rose-500 dark:text-rose-400 font-medium">
                          &ldquo;{style.name}&rdquo; মুছে ফেলবেন?
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="min-h-[40px] px-3.5 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text)]"
                          >
                            বাতিল
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleDelete(style.id)}
                            className="min-h-[40px] px-4 rounded-xl bg-rose-500/15 border border-rose-500/30 text-xs font-semibold text-rose-500 dark:text-rose-400"
                          >
                            {isBusy ? 'মুছছে...' : 'মুছুন'}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Hidden File Input */}
        <input
          ref={fileInputRef}
          type="file"
          accept=".json,application/json"
          onChange={(e) => void handleFilePicked(e)}
          className="hidden"
        />

        {/* Sticky Footer */}
        <div
          className="px-4 sm:px-5 py-3 border-t border-[var(--jx-border)] bg-[var(--jx-surface)] shrink-0"
          style={{ paddingBottom: 'max(12px, env(safe-area-inset-bottom))' }}
        >
          <button
            type="button"
            disabled={importing}
            onClick={() => fileInputRef.current?.click()}
            className="w-full min-h-[44px] rounded-xl jexra-gradient text-sm font-semibold inline-flex items-center justify-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F5C451] disabled:opacity-60 transition-opacity duration-200 ease-out motion-reduce:transition-none"
          >
            <Plus className="w-4 h-4" />
            <span>Add style (JSON)</span>
          </button>
        </div>
      </div>
    </div>
  );
}
