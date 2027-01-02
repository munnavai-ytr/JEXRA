'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, Download, Loader2, RotateCcw } from 'lucide-react';
import {
  FONT_CATALOG,
  FONT_CATEGORIES,
  getFontPreviewRequestText,
  getFontPreviewSample,
  getPreviewFamilyName,
  type CatalogFontEntry,
  type FontCategory,
  type ScriptId,
} from '@/lib/fonts/catalog';
import { fontSupportsAllScripts } from '@/lib/fonts/scripts';
import {
  ensureFontLoaded,
  ensurePreviewFontLoaded,
  getDownloadedFontIds,
} from '@/lib/fonts/store';
import { useCaptionStyleSheet } from './CaptionStyleSheet';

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
}

interface FontTileProps {
  entry: CatalogFontEntry;
  displayLabel: string;
  selected: boolean;
  downloaded: boolean;
  downloading: boolean;
  previewReady: boolean;
  disabled: boolean;
  scrollRoot: HTMLDivElement | null;
  onVisible: (entry: CatalogFontEntry) => void;
  onTap: (entry: CatalogFontEntry) => void;
}

function FontTile({
  entry,
  displayLabel,
  selected,
  downloaded,
  downloading,
  previewReady,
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

  const previewSample = getFontPreviewSample(entry);
  const statusText = selected
    ? 'Selected'
    : downloading
      ? 'Downloading'
      : downloaded || entry.builtIn
        ? 'Ready'
        : 'Download font';

  return (
    <button
      ref={buttonRef}
      type="button"
      disabled={disabled}
      aria-pressed={selected}
      aria-label={`${displayLabel}, ${statusText}`}
      onClick={() => onTap(entry)}
      className={`relative min-h-[48px] px-2 py-1 rounded-[8px] border-2 bg-[var(--jx-surface-2)] flex flex-col items-center justify-center text-center disabled:opacity-40 jx-press overflow-hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
        selected
          ? 'border-[var(--jx-accent)] text-[var(--jx-text)]'
          : 'border-transparent text-[var(--jx-text)]'
      }`}
    >
      {/* Top-left download / downloading badge (none once downloaded or built-in) */}
      {downloading ? (
        <span
          aria-hidden="true"
          className="absolute top-1 left-1 w-3 h-3 flex items-center justify-center pointer-events-none"
        >
          <Loader2 className="w-2.5 h-2.5 animate-spin text-[var(--jx-accent)]" strokeWidth={2.25} />
        </span>
      ) : !entry.builtIn && !downloaded ? (
        <span
          aria-hidden="true"
          className="absolute top-1 left-1 w-3 h-3 flex items-center justify-center pointer-events-none"
        >
          <Download className="w-2.5 h-2.5 text-[var(--jx-text-3)]" strokeWidth={2} />
        </span>
      ) : null}

      {previewSample ? (
        <>
          <span
            aria-hidden="true"
            className="w-full px-1 text-[15px] leading-tight truncate text-[var(--jx-text)]"
            style={{
              fontFamily: previewFamily,
              fontWeight: entry.weight,
            }}
          >
            {previewSample}
          </span>
          <span className="w-full px-0.5 text-[10px] leading-tight font-medium truncate text-[var(--jx-text-3)]">
            {displayLabel}
          </span>
        </>
      ) : (
        <span
          className="w-full px-1 text-[14px] leading-tight truncate text-[var(--jx-text)]"
          style={{
            fontFamily: previewFamily,
            fontWeight: entry.weight,
          }}
        >
          {displayLabel}
        </span>
      )}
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
}: FontPanelProps) {
  const { scrollRoot, setSubHeaderEl, setScrollEl, setFooterEl } = useCaptionStyleSheet();

  const [category, setCategory] = useState<CategoryTab>('All');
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

  // Hydrate cached font IDs lazily when the Font tab opens (never at app start)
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
    void ensurePreviewFontLoaded(entry, getFontPreviewRequestText(entry)).then((ok) => {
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

  const { matchingEntries, otherLanguageEntries } = useMemo(() => {
    const filtered =
      category === 'All'
        ? FONT_CATALOG
        : FONT_CATALOG.filter((entry) => entry.category === category);

    const matching: CatalogFontEntry[] = [];
    const others: CatalogFontEntry[] = [];
    for (const entry of filtered) {
      if (fontSupportsAllScripts(entry, usedScripts)) {
        matching.push(entry);
      } else {
        others.push(entry);
      }
    }
    return { matchingEntries: matching, otherLanguageEntries: others };
  }, [category, usedScripts]);

  const errorEntry = errorState
    ? FONT_CATALOG.find((e) => e.id === errorState.fontId) ?? null
    : null;
  const canReset = activeFont !== 'standard';

  const getDisplayLabel = (entry: CatalogFontEntry): string =>
    entry.id === 'standard' ? 'System' : entry.name;

  return (
    <div
      role="tabpanel"
      aria-label="Caption fonts"
      className="flex-1 min-h-0 flex flex-col relative"
    >
      {/* Sub-header: scrollable category tabs (left) + Reset icon button (right) */}
      <div
        ref={setSubHeaderEl}
        className="h-11 px-2 flex items-center justify-between gap-1 shrink-0"
      >
        <div
          role="tablist"
          aria-label="Font categories"
          className="flex-1 min-w-0 flex items-center justify-start gap-0.5 overflow-x-auto overscroll-x-contain touch-pan-x scroll-pl-1 scroll-pr-3 pr-3 jx-ai-ideas-scroll"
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
                onClick={(e) => {
                  setCategory(tab);
                  e.currentTarget.scrollIntoView?.({
                    behavior: 'smooth',
                    block: 'nearest',
                    inline: 'nearest',
                  });
                }}
                className={`min-h-[44px] px-2 text-[13px] font-semibold whitespace-nowrap shrink-0 disabled:opacity-40 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                  selected ? 'text-[var(--jx-text)]' : 'text-[var(--jx-text-3)]'
                }`}
              >
                {tab}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          aria-label="Reset font"
          disabled={disabled || !canReset}
          onClick={() => {
            setErrorState(null);
            onResetFont();
          }}
          className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl text-[var(--jx-text-2)] flex items-center justify-center shrink-0 disabled:opacity-35 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
        >
          <RotateCcw className="w-4 h-4" strokeWidth={2} />
        </button>
      </div>

      {/* Scrollable 3-column grid (matching scripts first, unsupported under "Other languages") */}
      <div
        ref={setScrollEl}
        className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-3 pt-1.5"
        style={{ paddingBottom: 'calc(16px + env(safe-area-inset-bottom))' }}
      >
        {matchingEntries.length > 0 && (
          <div className="grid grid-cols-3 gap-2">
            {matchingEntries.map((entry) => (
              <FontTile
                key={entry.id}
                entry={entry}
                displayLabel={getDisplayLabel(entry)}
                selected={activeFont === entry.id}
                downloaded={entry.builtIn || downloadedIds.has(entry.id)}
                downloading={downloadingId === entry.id}
                previewReady={entry.builtIn || previewReadyIds.has(entry.id)}
                disabled={disabled}
                scrollRoot={scrollRoot}
                onVisible={handleTileVisible}
                onTap={(target) => {
                  void applyWithDownload(target);
                }}
              />
            ))}
          </div>
        )}

        {otherLanguageEntries.length > 0 && (
          <div className={matchingEntries.length > 0 ? 'pt-3' : ''}>
            <p className="text-[11px] font-medium text-[var(--jx-text-3)] pb-1.5">
              Other languages
            </p>
            <div className="grid grid-cols-3 gap-2">
              {otherLanguageEntries.map((entry) => (
                <FontTile
                  key={entry.id}
                  entry={entry}
                  displayLabel={getDisplayLabel(entry)}
                  selected={activeFont === entry.id}
                  downloaded={entry.builtIn || downloadedIds.has(entry.id)}
                  downloading={downloadingId === entry.id}
                  previewReady={entry.builtIn || previewReadyIds.has(entry.id)}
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
        )}
      </div>

      {/* Inline error bar pinned to visible sheet bottom */}
      {errorState && (
        <div
          ref={setFooterEl}
          role="alert"
          className="shrink-0 mx-3 mb-2 rounded-lg bg-[var(--jx-page)] border border-[var(--jx-border)] pl-2.5 pr-1 min-h-[44px] flex items-center justify-between gap-2 will-change-transform"
          style={{ marginBottom: 'max(8px, env(safe-area-inset-bottom))' }}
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
  );
}
