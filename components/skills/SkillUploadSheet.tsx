'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronRight,
  FileText,
  Loader2,
  Upload,
  X,
} from 'lucide-react';
import {
  formatSkillBytes,
  isAcceptedSkillFileNameOrMime,
  SKILL_NAME_MAX,
  validateSkillName,
} from '@/lib/skills';
import {
  discardStagedSkill,
  finalizeStagedSkill,
  SkillUploadProgress,
  StagedSkillResult,
  stageSkillFilesInIndexedDb,
} from '@/lib/skillWorkerClient';
import { SkillRecord } from '@/lib/types';
import { useAppStore } from '@/store/useAppStore';

interface SkillUploadSheetProps {
  open: boolean;
  replaceSkill?: SkillRecord | null;
  onSaved: (skill: SkillRecord) => void;
  onClose: () => void;
}

export function SkillUploadSheet({
  open,
  replaceSkill,
  onSaved,
  onClose,
}: SkillUploadSheetProps) {
  const upsertSkillInStore = useAppStore((s) => s.upsertSkillInStore);
  const addToast = useAppStore((s) => s.addToast);

  const isReplaceMode = Boolean(replaceSkill);

  const [name, setName] = useState(replaceSkill?.name ?? '');
  const [nameError, setNameError] = useState('');
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [dragOver, setDragOver] = useState(false);

  const [parsing, setParsing] = useState(false);
  const [progress, setProgress] = useState<SkillUploadProgress | null>(null);
  const [staged, setStaged] = useState<StagedSkillResult | null>(null);
  const [fileError, setFileError] = useState('');
  const [outlineExpanded, setOutlineExpanded] = useState(false);
  const [saving, setSaving] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const parseAbortRef = useRef<AbortController | null>(null);
  const stagedRef = useRef<StagedSkillResult | null>(null);

  useEffect(() => {
    stagedRef.current = staged;
  }, [staged]);

  const cleanupStaged = useCallback(async (target: StagedSkillResult | null) => {
    if (!target) return;
    stagedRef.current = null;
    await discardStagedSkill(target).catch(() => undefined);
  }, []);

  const handleClose = useCallback(() => {
    parseAbortRef.current?.abort();
    parseAbortRef.current = null;
    if (stagedRef.current) {
      void cleanupStaged(stagedRef.current);
    }
    onClose();
  }, [cleanupStaged, onClose]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [open, handleClose]);

  useEffect(() => {
    return () => {
      parseAbortRef.current?.abort();
      if (stagedRef.current) {
        void discardStagedSkill(stagedRef.current).catch(() => undefined);
      }
    };
  }, []);

  if (!open) return null;

  const startStagingFiles = async (files: File[]) => {
    setFileError('');
    setOutlineExpanded(false);

    if (files.length === 0) return;

    const rejected = files.find((f) => !isAcceptedSkillFileNameOrMime(f));
    if (rejected) {
      setFileError(
        `"${rejected.name}" is not a text or Markdown file. Please upload .md or .txt text files.`
      );
      return;
    }

    // Abort any running parse and discard any unsaved previous staging revision
    parseAbortRef.current?.abort();
    if (stagedRef.current) {
      await cleanupStaged(stagedRef.current);
    }
    setStaged(null);

    const controller = new AbortController();
    parseAbortRef.current = controller;
    setSelectedFiles(files);
    setParsing(true);

    const totalBytes = files.reduce((sum, f) => sum + (f.size || 0), 0);
    setProgress({
      percent: 0,
      processedBytes: 0,
      totalBytes,
      currentFileName: files[0]?.name || '',
      sectionCount: 0,
    });

    try {
      const result = await stageSkillFilesInIndexedDb({
        skillId: replaceSkill?.id,
        files,
        signal: controller.signal,
        onProgress: (p) => setProgress(p),
      });
      setStaged(result);
      stagedRef.current = result;

      // Suggest name from first filename only if in Create mode and name is still blank
      if (!isReplaceMode && !name.trim() && files[0]?.name) {
        const base = files[0].name
          .replace(/\.[^.]+$/, '')
          .replace(/[_-]+/g, ' ')
          .trim()
          .slice(0, SKILL_NAME_MAX);
        if (base) {
          setName(base);
          setNameError('');
        }
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setProgress(null);
        setSelectedFiles([]);
      } else {
        setFileError(
          err instanceof Error ? err.message : 'Could not read the selected file(s).'
        );
        setProgress(null);
      }
    } finally {
      if (parseAbortRef.current === controller) {
        parseAbortRef.current = null;
      }
      setParsing(false);
    }
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const list = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    if (list.length > 0) {
      void startStagingFiles(list);
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setDragOver(false);
    if (parsing || saving) return;
    const list = e.dataTransfer?.files ? Array.from(e.dataTransfer.files) : [];
    if (list.length > 0) {
      void startStagingFiles(list);
    }
  };

  const handleCancelParse = () => {
    parseAbortRef.current?.abort();
    parseAbortRef.current = null;
    setParsing(false);
    setProgress(null);
    setSelectedFiles([]);
    setFileError('');
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (parsing || saving) return;

    const finalName = isReplaceMode && replaceSkill ? replaceSkill.name : name;
    const nameCheck = validateSkillName(finalName);
    if (!nameCheck.valid) {
      setNameError(nameCheck.error || 'Skill name is required.');
      return;
    }

    if (!staged) {
      setFileError('Please choose at least one text or Markdown file.');
      return;
    }

    setSaving(true);
    try {
      const saved = await finalizeStagedSkill({
        staged,
        name: nameCheck.name,
        existingSkill: replaceSkill ?? null,
      });
      stagedRef.current = null;
      upsertSkillInStore(saved);
      addToast({
        type: 'success',
        title: isReplaceMode ? 'Skill files updated' : 'Skill saved',
        message: saved.name,
      });
      onSaved(saved);
      onClose();
    } catch (err) {
      addToast({
        type: 'error',
        title: 'Could not save Skill',
        message: err instanceof Error ? err.message : 'Please try again.',
      });
    } finally {
      setSaving(false);
    }
  };

  const selectedTotalBytes = selectedFiles.reduce((sum, f) => sum + (f.size || 0), 0);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-xs p-0 sm:p-4 transition-opacity duration-200 ease-out motion-reduce:transition-none"
      role="dialog"
      aria-modal="true"
      aria-label={isReplaceMode ? 'Replace Skill file' : 'Upload Skill'}
      onClick={handleClose}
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
              {isReplaceMode ? 'Replace Skill file' : 'Upload Skill'}
            </h2>
            <p className="text-xs text-[var(--jx-text-3)] mt-0.5 truncate">
              Skills are stored on this device.
            </p>
          </div>

          <button
            type="button"
            onClick={handleClose}
            aria-label="Close upload sheet"
            className="min-w-[44px] min-h-[44px] -mr-2 rounded-xl flex items-center justify-center text-[var(--jx-text-2)] hover:text-[var(--jx-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F5C451] transition-colors duration-200 ease-out motion-reduce:transition-none shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Form Body (exact two inputs: Skill name + File picker / drop area) */}
        <form onSubmit={handleSave} className="flex-1 flex flex-col min-h-0">
          <div className="flex-1 overflow-y-auto overscroll-contain p-4 sm:p-5 space-y-4">
            {/* Input 1: Skill Name */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="skill-upload-name"
                  className="text-xs font-medium text-[var(--jx-text)]"
                >
                  Skill name
                </label>
                <span className="font-mono text-[11px] text-[var(--jx-text-3)]">
                  {name.length}/{SKILL_NAME_MAX}
                </span>
              </div>
              <input
                id="skill-upload-name"
                type="text"
                maxLength={SKILL_NAME_MAX}
                required
                readOnly={isReplaceMode}
                disabled={saving}
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  if (nameError) setNameError('');
                }}
                placeholder="e.g. Documentary Storytelling Guide"
                className={`w-full min-h-[44px] rounded-xl bg-[var(--jx-surface-2)] border px-3.5 text-sm text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] leading-[1.7] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F5C451] transition-colors duration-200 ease-out motion-reduce:transition-none ${
                  nameError
                    ? 'border-rose-500/60'
                    : 'border-[var(--jx-border)]'
                } ${isReplaceMode ? 'opacity-80 cursor-default' : ''}`}
              />
              {isReplaceMode && (
                <p className="text-[11px] text-[var(--jx-text-3)]">
                  Replacing files keeps this Skill&apos;s name and selection.
                </p>
              )}
              {nameError && (
                <p role="alert" className="text-xs text-rose-500 dark:text-rose-400">
                  {nameError}
                </p>
              )}
            </div>

            {/* Input 2: File Picker / Drop Area */}
            <div className="space-y-2">
              <span className="block text-xs font-medium text-[var(--jx-text)]">
                Skill file(s)
              </span>

              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept=".md,.markdown,.txt,text/plain,text/markdown,*/*"
                onChange={handleFileInputChange}
                className="hidden"
              />

              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  if (!parsing && !saving) setDragOver(true);
                }}
                onDragLeave={() => setDragOver(false)}
                onDrop={handleDrop}
                className={`rounded-2xl border border-dashed p-5 text-center transition-colors duration-200 ease-out motion-reduce:transition-none ${
                  dragOver
                    ? 'border-[var(--jx-accent)] bg-[var(--jx-accent)]/5'
                    : 'border-[var(--jx-border)] bg-[var(--jx-surface-2)]/60'
                }`}
              >
                <div className="w-10 h-10 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] flex items-center justify-center mx-auto mb-2.5">
                  <Upload className="w-4 h-4 text-[var(--jx-accent)]" />
                </div>
                <p className="text-sm font-medium text-[var(--jx-text)]">
                  Drop .md or .txt files here
                </p>
                <p className="text-xs text-[var(--jx-text-3)] mt-1 leading-[1.7]">
                  Select one or multiple plain text or Markdown files of any size.
                </p>
                <div className="mt-3">
                  <button
                    type="button"
                    disabled={parsing || saving}
                    onClick={() => fileInputRef.current?.click()}
                    className="min-h-[44px] px-4 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] hover:border-[var(--jx-accent)]/60 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F5C451] transition-colors duration-200 ease-out motion-reduce:transition-none"
                  >
                    {staged ? 'Choose different file(s)' : 'Choose file(s)'}
                  </button>
                </div>
              </div>

              {/* Error Banner */}
              {fileError && (
                <div
                  role="alert"
                  className="rounded-xl bg-rose-500/10 border border-rose-500/25 p-3 flex items-start gap-2.5 text-xs text-rose-500 dark:text-rose-400"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <p className="leading-[1.6]">{fileError}</p>
                </div>
              )}

              {/* Live Streaming Progress Bar + Cancel */}
              {parsing && progress && (
                <div className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-[var(--jx-text)] truncate">
                      Reading {progress.currentFileName || 'files'}...
                    </span>
                    <span className="font-mono text-[var(--jx-text-2)] shrink-0">
                      {progress.percent}%
                    </span>
                  </div>

                  <div className="w-full h-2 rounded-full bg-[var(--jx-surface)] overflow-hidden border border-[var(--jx-border)]">
                    <div
                      className="h-full jexra-gradient transition-all duration-200 ease-out motion-reduce:transition-none"
                      style={{ width: `${Math.max(4, progress.percent)}%` }}
                    />
                  </div>

                  <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--jx-text-3)]">
                    <span className="truncate">
                      {formatSkillBytes(progress.processedBytes)} /{' '}
                      {formatSkillBytes(selectedTotalBytes)} · {progress.sectionCount} sections
                    </span>
                    <button
                      type="button"
                      onClick={handleCancelParse}
                      className="min-h-[44px] px-3 rounded-lg bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text)] hover:border-rose-500/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F5C451] shrink-0"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {/* Staged File Summary & Short Collapsed Outline */}
              {!parsing && staged && (
                <div className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3.5 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2.5 min-w-0">
                      <FileText className="w-4 h-4 text-[var(--jx-accent)] shrink-0 mt-0.5" />
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-[var(--jx-text)] truncate">
                          {staged.fileNames.join(', ')}
                        </p>
                        <p className="text-[11px] text-[var(--jx-text-3)] font-mono mt-0.5">
                          {formatSkillBytes(staged.totalBytes)} · {staged.sectionCount}{' '}
                          {staged.sectionCount === 1 ? 'section' : 'sections'}
                        </p>
                      </div>
                    </div>
                    <Check className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                  </div>

                  <button
                    type="button"
                    aria-expanded={outlineExpanded}
                    onClick={() => setOutlineExpanded((prev) => !prev)}
                    className="w-full min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] flex items-center justify-between gap-2 text-xs font-medium text-[var(--jx-text-2)] hover:text-[var(--jx-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F5C451] transition-colors duration-200 ease-out motion-reduce:transition-none"
                  >
                    <span>
                      {staged.sectionCount}{' '}
                      {staged.sectionCount === 1 ? 'section' : 'sections'} found
                    </span>
                    {outlineExpanded ? (
                      <ChevronDown className="w-4 h-4 shrink-0" />
                    ) : (
                      <ChevronRight className="w-4 h-4 shrink-0" />
                    )}
                  </button>

                  {outlineExpanded && (
                    <div className="max-h-48 overflow-y-auto rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] divide-y divide-[var(--jx-border)]">
                      {staged.outline.slice(0, 60).map((item) => (
                        <div key={item.id} className="px-3 py-2 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-medium text-[var(--jx-text)] leading-[1.7] truncate">
                              {item.title}
                            </span>
                            <span className="font-mono text-[10px] text-[var(--jx-text-3)] shrink-0">
                              {item.charCount} ch
                            </span>
                          </div>
                          {staged.fileNames.length > 1 && (
                            <p className="text-[10px] text-[var(--jx-text-3)] truncate">
                              {item.fileName}
                            </p>
                          )}
                        </div>
                      ))}
                      {staged.outline.length > 60 && (
                        <p className="px-3 py-2 text-[11px] text-[var(--jx-text-3)] text-center">
                          + {staged.outline.length - 60} more sections indexed
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Sticky Footer with Single Primary CTA */}
          <div
            className="px-4 sm:px-5 py-3 border-t border-[var(--jx-border)] bg-[var(--jx-surface)] shrink-0"
            style={{ paddingBottom: 'max(12px, env(safe-area-inset-bottom))' }}
          >
            <button
              type="submit"
              disabled={parsing || saving || !staged}
              className="w-full min-h-[44px] rounded-xl jexra-gradient text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F5C451] transition-opacity duration-200 ease-out motion-reduce:transition-none"
            >
              {saving && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>{saving ? 'Saving Skill...' : 'Save Skill'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
