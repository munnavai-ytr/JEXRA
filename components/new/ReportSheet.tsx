'use client';

import { useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import type { UserReport } from '@/lib/edit';
import { BottomSheetFrame } from '@/components/ai/BottomSheetFrame';

interface ReportSheetProps {
  open: boolean;
  report: UserReport;
  isAdmin: boolean;
  onClose: () => void;
}

export function ReportSheet({ open, report, isAdmin, onClose }: ReportSheetProps) {
  const [techOpen, setTechOpen] = useState(false);

  return (
    <BottomSheetFrame
      open={open}
      onClose={onClose}
      title="Report"
      subtitle={report.usage.summaryLine}
    >
      <div className="space-y-4">
        {/* Your video */}
        <section className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3.5 space-y-2">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--jx-text-3)]">
            Your video
          </p>
          <p className="text-sm font-semibold text-[var(--jx-text)]">{report.video.title}</p>
          <div className="grid grid-cols-2 gap-2 text-xs">
            <div>
              <p className="text-[var(--jx-text-3)]">Length</p>
              <p className="text-[var(--jx-text)] font-medium">{report.video.durationSec}s</p>
            </div>
            <div>
              <p className="text-[var(--jx-text-3)]">Scenes</p>
              <p className="text-[var(--jx-text)] font-medium">{report.video.sceneCount}</p>
            </div>
            <div>
              <p className="text-[var(--jx-text-3)]">Voice</p>
              <p className="text-[var(--jx-text)] font-medium truncate">
                {report.video.voiceLabel}
              </p>
            </div>
            <div>
              <p className="text-[var(--jx-text-3)]">Captions</p>
              <p className="text-[var(--jx-text)] font-medium">{report.video.captionsLabel}</p>
            </div>
          </div>
        </section>

        {/* Scenes */}
        <section className="space-y-2">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--jx-text-3)]">
            Scenes
          </p>
          <ul className="space-y-1.5">
            {report.scenes.map((scene) => (
              <li
                key={scene.index}
                className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 py-2 flex items-center justify-between gap-2 text-xs"
              >
                <div className="flex items-center gap-2 min-w-0">
                  {scene.edited && (
                    <span
                      className="w-2 h-2 rounded-full bg-rose-500 shrink-0"
                      aria-label="Edited"
                    />
                  )}
                  <span className="text-[var(--jx-text)] truncate">
                    {scene.index + 1}. {scene.title}
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {scene.edited && (
                    <span className="text-[10px] font-semibold text-rose-500">Edited</span>
                  )}
                  <span className="text-[var(--jx-text-3)] tabular-nums">
                    {scene.durationSec}s
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </section>

        {/* Changes made */}
        <section className="space-y-2">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--jx-text-3)]">
            Changes made ({report.changes.length})
          </p>
          {report.changes.length === 0 ? (
            <p className="text-xs text-[var(--jx-text-3)] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 py-2.5">
              No edits made yet — this is the original video.
            </p>
          ) : (
            <ul className="space-y-1.5 max-h-[180px] overflow-y-auto">
              {report.changes.map((chg) => (
                <li
                  key={chg.id}
                  className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 py-2 space-y-0.5 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[var(--jx-text)] truncate">
                      {chg.title}
                    </span>
                    <span className="text-[10px] font-medium text-[var(--jx-text-3)] shrink-0">
                      {chg.kindLabel}
                      {chg.sceneIndex !== undefined ? ` · S${chg.sceneIndex + 1}` : ''}
                    </span>
                  </div>
                  {chg.request && (
                    <p className="text-[11px] text-[var(--jx-text-2)] break-words">
                      {chg.request}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Usage */}
        <section className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3.5 py-2.5 flex items-center justify-between text-xs">
          <span className="text-[var(--jx-text-3)]">Usage</span>
          <span className="text-[var(--jx-text)] font-medium">{report.usage.summaryLine}</span>
        </section>

        {/* Admin-only technical details */}
        {isAdmin && report.technical && (
          <section className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] overflow-hidden">
            <button
              type="button"
              onClick={() => setTechOpen((v) => !v)}
              aria-expanded={techOpen}
              className="w-full px-3.5 py-2.5 flex items-center justify-between text-xs font-semibold text-[var(--jx-text-2)]"
            >
              <span>Technical details (admin)</span>
              {techOpen ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </button>
            {techOpen && (
              <div className="px-3.5 pb-3 pt-1 border-t border-[var(--jx-border)] text-[11px] font-mono text-[var(--jx-text-2)] space-y-1">
                <p>Model: {report.technical.model || 'n/a'}</p>
                <p>
                  Calls: {report.technical.callsUsed}/{report.technical.maxCalls}
                </p>
                <p>Prompt: {report.technical.promptVersion || 'n/a'}</p>
                <p>
                  Fallbacks: {report.technical.fallbackCount} · Auto-fixes:{' '}
                  {report.technical.fixesCount} · Warnings: {report.technical.warningsCount}
                </p>
                {report.technical.builtAt && <p>Built: {report.technical.builtAt}</p>}
              </div>
            )}
          </section>
        )}
      </div>
    </BottomSheetFrame>
  );
}
