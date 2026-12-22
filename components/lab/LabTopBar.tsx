'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Package } from 'lucide-react';
import { LabPackSheet } from './LabPackSheet';

export interface LabTopBarProps {
  title: string;
  subtitle?: string;
  backHref: string;
  backLabel?: string;
  onPackChanged?: () => void;
  defaultPackKind?: 'characters' | 'animations' | 'props' | 'worlds';
  extraAction?: React.ReactNode;
}

export function LabTopBar({
  title,
  subtitle,
  backHref,
  backLabel = 'Back',
  onPackChanged,
  defaultPackKind = 'characters',
  extraAction,
}: LabTopBarProps) {
  const [packOpen, setPackOpen] = useState(false);

  return (
    <>
      <header className="flex items-center justify-between gap-2 sm:gap-3">
        <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
          <Link
            href={backHref}
            aria-label={backLabel}
            className="min-w-[44px] min-h-[44px] rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] flex items-center justify-center text-[var(--jx-text)] hover:border-[var(--jx-accent)]/50 shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
          </Link>
          <div className="min-w-0">
            <h1 className="text-lg sm:text-xl font-display font-bold text-[var(--jx-text)] truncate leading-[1.3]">
              {title}
            </h1>
            {subtitle && (
              <p className="text-xs text-[var(--jx-text-2)] truncate leading-[1.5]">
                {subtitle}
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {extraAction}
          <button
            type="button"
            onClick={() => setPackOpen(true)}
            className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] hover:border-[var(--jx-accent)]/50 inline-flex items-center gap-1.5 shrink-0"
          >
            <Package className="w-4 h-4 text-[var(--jx-accent)]" />
            <span className="hidden sm:inline">Library pack</span>
            <span className="sm:hidden">Pack</span>
          </button>
        </div>
      </header>

      <LabPackSheet
        open={packOpen}
        onClose={() => setPackOpen(false)}
        onChanged={onPackChanged}
        defaultKind={defaultPackKind}
      />
    </>
  );
}
