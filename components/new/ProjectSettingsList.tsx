'use client';

import type { ReactNode } from 'react';

export interface ProjectSettingRow {
  id: string;
  label: string;
  control: ReactNode;
  extra?: ReactNode;
}

export function ProjectSettingsList({ rows }: { rows: ProjectSettingRow[] }) {
  return (
    <section
      aria-label="Video settings"
      className="rounded-[16px] bg-[var(--jx-surface)] border border-[var(--jx-border)] divide-y divide-[var(--jx-border)]"
    >
      {rows.map((row) => (
        <div key={row.id} className="px-4 py-3 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <span className="text-[13px] font-medium text-[var(--jx-text-2)]">
              {row.label}
            </span>
            <div className="flex flex-wrap items-center gap-1">{row.control}</div>
          </div>
          {row.extra}
        </div>
      ))}
    </section>
  );
}
