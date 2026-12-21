'use client';

import React, { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { getAllAnimNotes } from '@/lib/lab/db';

export function CopyAnimNotesButton({ compact = false }: { compact?: boolean }) {
  const [status, setStatus] = useState<'idle' | 'copied' | 'empty' | 'error'>('idle');

  const handleCopy = async () => {
    try {
      const notes = await getAllAnimNotes();
      if (notes.length === 0) {
        setStatus('empty');
        window.setTimeout(() => setStatus('idle'), 1800);
        return;
      }
      const text = notes.map((n) => `${n.id} — ${n.note.trim()}`).join('\n');
      await navigator.clipboard.writeText(text);
      setStatus('copied');
      window.setTimeout(() => setStatus('idle'), 1800);
    } catch {
      setStatus('error');
      window.setTimeout(() => setStatus('idle'), 1800);
    }
  };

  const label =
    status === 'copied'
      ? 'Copied notes'
      : status === 'empty'
        ? 'No notes yet'
        : status === 'error'
          ? 'Copy failed'
          : compact
            ? 'Notes'
            : 'Copy all notes';

  return (
    <button
      type="button"
      onClick={() => void handleCopy()}
      className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] hover:border-[var(--jx-accent)]/50 inline-flex items-center gap-1.5 shrink-0"
      title="Copy all saved animation review notes"
    >
      {status === 'copied' ? (
        <Check className="w-4 h-4 text-emerald-500" />
      ) : (
        <Copy className="w-4 h-4 text-[var(--jx-text-2)]" />
      )}
      <span className={compact ? 'hidden sm:inline' : ''}>{label}</span>
    </button>
  );
}
