'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, Check, Download, Loader2, RotateCcw } from 'lucide-react';
import {
  FONT_CATALOG,
  FONT_CATEGORIES,
  getPreviewFamilyName,
  type CatalogFontEntry,
  type FontCategory,
  type ScriptId,
} from '@/lib/fonts/catalog';
import {
  fontSupportsAllScripts,
  formatScriptSupportLabel,
} from '@/lib/fonts/scripts';
import {
  ensureFontLoaded,
  ensurePreviewFontLoaded,
  getDownloadedFontIds,
} from '@/lib/fonts/store';

type CategoryTab = 'All' | FontCategory;
const CATEGORY_TABS: readonly CategoryTab[] = ['All', ...FONT_CATEGORIES];

interface FontPanelProps {
  activeFont: string;
  captionText: string;
  usedScripts: readonly ScriptId[];
  projectLanguage?: string;
  disabled?: boolean;
  onSelectFont: (fontId: string) => void;
  onResetFont: () => void;
  onClose: () => void;
}

interface FontTileProps {
  entry: CatalogFontEntry;
  selected: boolean;
  downloaded: boolean;
  downloading: boolean;
  previewReady: boolean;
  supportsCurrent: boolean;
  disabled: boolean;
  scrollRoot: HTMLDivElement | null;
  onVisible: (entry: CatalogFontEntry) => void;
  onTap: (entry: CatalogFontEntry) => void;
}

function FontTile({
  entry,
  selected,
  downloaded,
  downloading,
  previewReady,
  supportsCurrent,
  disabled,
  scrollRoot,
  onVisible,
  onTap,
}: FontTileProps) {
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const onVisibleRef = useRef(onVisible);
  useEffect(() => {
    onVisibleRef.current = onVisible;
  }, [onVisible]);

  useEffect(() => {
    if (entry.builtIn || previewReady) return;
    const el = buttonRef.current;
    if (!el) return;

    if (typeof IntersectionObserver === 'undefined') {
      onVisibleRef.current(entry);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((item) => item.isIntersecting)) {
          observer.disconnect();
          onVisibleRef.current(entry);
        }
      },
      {
        root: scrollRoot,
        rootMargin: '40px 0px',
        threshold: 0.01,
      }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [entry, previewReady, scrollRoot]);

  const previewFamily = entry.builtIn
    ? entry.legacyFontStack ?? `"${entry.registeredFamily}", system-ui, sans-serif`
    : previewReady
      ? `"${getPreviewFamilyName(entry)}", system-ui, sans-serif`
      : 'system-ui, sans-serif';

  const statusText = selected
    ? 'Selected'
    : downloading
      ? 'Downloading'
      : downloaded || entry.builtIn
        ? 'Ready'
        : 'Download font';

  const scriptNote = !supportsCurrent ? formatScriptSupportLabel(entry) : '';

  return (
    <button
      ref={buttonRef}
      type="button"
      disabled={disabled}
      aria-pressed={selected}
      aria-label={`${entry.name}, ${statusText}${scriptNote ? `, ${scriptNote}` : ''}`}
      onClick={() => onTap(entry)}
      className={`relative min-h-[54px] h-[56px] px-1.5 pt-2 pb-1 rounded-xl border bg-[var(--jx-surface-2)] flex flex-col items-center justify-center gap-0.5 text-center disabled:opacity-40 jx-press overflow-hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
        selected
          ? 'border-[var(--jx-accent)] text-[var(--jx-text)]'
          : 'border-[var(--jx-border)] text-[var(--jx-text)]'
      }`}
    >
      {/* Top-right status icon */}
      <span
        aria-hidden="true"
        className="absolute top-1 right-1 w-3.5 h-3.5 flex items-center justify-center pointer-events-none"
      >
        {downloading ? (
          <Loader2 className="w-3 h-3 animate-spin text-[var(--jx-accent)]" strokeWidth={2.25} />
        ) : selected ? (
          <Check className="w-3 h-3 text-[var(--jx-accent)]" strokeWidth={2.75} />
        ) : !entry.builtIn && !downloaded ? (
          <Download className="w-3 h-3 text-[var(--jx-text-3)]" strokeWidth={2} />
        ) : null}
      </span>

      <span
        className="w-full px-2 text-[13px] leading-tight truncate text-[var(--jx-text)]"
        style={{
          fontFamily: previewFamily,
          fontWeight: entry.weight,
        }}
      >
        {entry.name}
      </span>

      {scriptNote ? (
        <span className="w-full text-[9.5px] leading-none text-[var(--jx-text-3)] truncate">
          {scriptNote}
        </span>
      ) : null}
    </button>
  );
}

export function FontPanel({
  activeFont,
  captionText,
  usedScripts,
  projectLanguage,
  disabled = false,
  onSelectFont,
  onResetFont,
  onClose,
}: FontPanelProps) {
  const [category, setCategory] = useState<CategoryTab>('All');
  const [scrollRoot, setScrollRoot] = useState<HTMLDivElement | null>(null);
  const [downloadedIds, setDownloadedIds] = useState<Set<string>>(() => new Set());
  const [previewReadyIds, setPreviewReadyIds] = useState<Set<string>>(() => new Set());
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [errorState, setErrorState] = useState<{ fontId: string; message: string } | null>(null);

  const mountedRef = useRef(true);
  const requestTokenRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Hydrate cached font IDs lazily when the Font panel opens (never at app start)
  useEffect(() => {
    let active = true;
    void getDownloadedFontIds().then((ids) => {
      if (active) {
        setDownloadedIds(ids);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const handleTileVisible = useCallback((entry: CatalogFontEntry) => {
    if (entry.builtIn) return;
    void ensurePreviewFontLoaded(entry, entry.name).then((ok) => {
      if (!mountedRef.current || !ok) return;
      setPreviewReadyIds((prev) => {
        if (prev.has(entry.id)) return prev;
        const next = new Set(prev);
        next.add(entry.id);
        return next;
      });
    });
  }, []);

  const applyWithDownload = useCallback(
    async (entry: CatalogFontEntry) => {
      if (disabled) return;
      setErrorState(null);

      if (entry.builtIn) {
        // Built-in fonts apply immediately without network wait.
        onSelectFont(entry.id);
        return;
      }

      const token = requestTokenRef.current + 1;
      requestTokenRef.current = token;
      setDownloadingId(entry.id);

      try {
        const res = await ensureFontLoaded(entry.id, captionText, {
          projectLanguage,
        });
        if (!mountedRef.current || requestTokenRef.current !== token) return;

        if (res.failedFont) {
          setErrorState({
            fontId: entry.id,
            message: `Could not load ${entry.name}. Check your connection and try again.`,
          });
          return;
        }

        setDownloadedIds((prev) => {
          if (prev.has(entry.id)) return prev;
          const next = new Set(prev);
          next.add(entry.id);
          return next;
        });

        onSelectFont(entry.id);

        if (res.failedFallbackScripts.length > 0) {
          setErrorState({
            fontId: entry.id,
            message: `${entry.name} applied. Some language letters could not download yet.`,
          });
        }
      } catch {
        if (!mountedRef.current || requestTokenRef.current !== token) return;
        setErrorState({
          fontId: entry.id,
          message: `Could not load ${entry.name}. Check your connection and try again.`,
        });
      } finally {
        if (mountedRef.current && requestTokenRef.current === token) {
          setDownloadingId(null);
        }
      }
    },
    [disabled, captionText, projectLanguage, onSelectFont]
  );

  const visibleEntries = useMemo(() => {
    const filtered =
      category === 'All'
        ? FONT_CATALOG
        : FONT_CATALOG.filter((entry) => entry.category === category);

    // Fonts supporting all scripts used in current captions appear first.
    const matching: CatalogFontEntry[] = [];
    const others: CatalogFontEntry[] = [];
    for (const entry of filtered) {
      if (fontSupportsAllScripts(entry, usedScripts)) {
        matching.push(entry);
      } else {
        others.push(entry);
      }
    }
    return [...matching, ...others];
  }, [category, usedScripts]);

  const errorEntry = errorState
    ? FONT_CATALOG.find((e) => e.id === errorState.fontId) ?? null
    : null;
  const canReset = activeFont !== 'standard';

  return (
    <div
      role="region"
      aria-label="Caption font picker"
      className="shrink-0 bg-[var(--jx-surface)] border-t border-[var(--jx-border)] flex flex-col overflow-hidden"
    >
      {/* 1. Category tabs (no underline, matches Basic tool) */}
      <div
        role="tablist"
        aria-label="Font categories"
        className="h-11 px-2 flex items-center justify-start sm:justify-center gap-1 overflow-x-auto shrink-0"
      >
        {CATEGORY_TABS.map((tab) => {
          const selected = category === tab;
          return (
            <button
              key={tab}
              type="button"
              role="tab"
              aria-selected={selected}
              disabled={disabled}
              onClick={() => setCategory(tab)}
              className={`min-h-[44px] px-2.5 text-[12.5px] font-semibold whitespace-nowrap shrink-0 disabled:opacity-40 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                selected ? 'text-[var(--jx-text)]' : 'text-[var(--jx-text-3)]'
              }`}
            >
              {tab}
            </button>
          );
        })}
      </div>

      {/* 2. Fixed-height 3-column lazy font grid with inline overlay error bar */}
      <div className="relative h-[126px] shrink-0">
        <div
          ref={setScrollRoot}
          className="h-full overflow-y-auto px-3 pb-2"
        >
          <div className="grid grid-cols-3 gap-1.5">
            {visibleEntries.map((entry) => (
              <FontTile
                key={entry.id}
                entry={entry}
                selected={activeFont === entry.id}
                downloaded={entry.builtIn || downloadedIds.has(entry.id)}
                downloading={downloadingId === entry.id}
                previewReady={entry.builtIn || previewReadyIds.has(entry.id)}
                supportsCurrent={fontSupportsAllScripts(entry, usedScripts)}
                disabled={disabled}
                scrollRoot={scrollRoot}
                onVisible={handleTileVisible}
                onTap={(target) => {
                  void applyWithDownload(target);
                }}
              />
            ))}
          </div>
        </div>

        {errorState && (
          <div
            role="alert"
            className="absolute inset-x-3 bottom-1.5 rounded-lg bg-[var(--jx-page)] border border-[var(--jx-border)] pl-2.5 pr-1 min-h-[44px] flex items-center justify-between gap-2"
          >
            <div className="flex items-center gap-1.5 min-w-0">
              <AlertCircle className="w-3.5 h-3.5 text-[#EF4444] shrink-0" strokeWidth={2} />
              <p className="text-[11px] leading-tight text-[var(--jx-text)] truncate">
                {errorState.message}
              </p>
            </div>
            {errorEntry && (
              <button
                type="button"
                disabled={disabled || downloadingId === errorEntry.id}
                onClick={() => {
                  void applyWithDownload(errorEntry);
                }}
                className="shrink-0 min-h-[44px] px-2.5 text-[11.5px] font-semibold text-[var(--jx-accent)] whitespace-nowrap disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] rounded-md"
              >
                Retry
              </button>
            )}
          </div>
        )}
      </div>

      {/* 3. Bottom bar (48px + safe-area) replacing the caption toolbar */}
      <div
        className="border-t border-[var(--jx-border)] px-2 flex items-center justify-between gap-2 shrink-0"
        style={{
          minHeight: 'calc(48px + env(safe-area-inset-bottom))',
          paddingBottom: 'env(safe-area-inset-bottom)',
        }}
      >
        <div className="flex-1 basis-0 min-w-0 flex items-center justify-start">
          <button
            type="button"
            disabled={disabled || !canReset}
            onClick={() => {
              setErrorState(null);
              onResetFont();
            }}
            className="min-h-[44px] px-2.5 rounded-xl text-[12.5px] font-medium text-[var(--jx-text)] inline-flex items-center gap-1.5 disabled:opacity-35 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            <RotateCcw className="w-3.5 h-3.5 shrink-0" strokeWidth={2} />
            <span>Reset</span>
          </button>
        </div>

        <span className="text-[13px] font-semibold text-[var(--jx-text)] whitespace-nowrap shrink-0">
          Font
        </span>

        <div className="flex-1 basis-0 min-w-0 flex items-center justify-end">
          <button
            type="button"
            aria-label="Done choosing font"
            onClick={onClose}
            className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl text-[var(--jx-text)] flex items-center justify-center jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            <Check className="w-5 h-5" strokeWidth={2} />
          </button>
        </div>
      </div>
    </div>
  );
}
