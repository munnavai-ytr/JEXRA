'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, Download, Loader2 } from 'lucide-react';
import {
  CAPTION_PHRASE_STYLE_IDS,
  type CaptionLook,
  type CaptionPhraseStyleId,
  type CaptionWord,
  type FrameCaptionWord,
} from '@/lib/engine';
import type { CaptionEditOp, CaptionLine, CaptionPresetChoice } from '@/lib/edit';
import {
  getCatalogFont,
  getPreviewFamilyName,
  type CatalogFontEntry,
  type ScriptId,
} from '@/lib/fonts/catalog';
import { detectTextDirection } from '@/lib/fonts/scripts';
import {
  ensureFontLoaded,
  ensurePreviewFontLoaded,
  getDownloadedFontIds,
} from '@/lib/fonts/store';
import {
  CAPTION_PHRASE_STYLE_LABELS,
  drawPhraseCaptions,
  getCaptionPreset,
  getPhraseStyleDefaultFontId,
  getPhraseStyleSecondaryFontId,
  PHRASE_DEFAULT_STROKE_RATIO,
  resolveCaptionStrokeRatio,
  resolveFontConfig,
  resolveInitialPhraseStyleTab,
  type CaptionFontId,
  type PhraseStyleLanguageTab,
} from '@/lib/render3d';
import { useCaptionStyleSheet } from './CaptionStyleSheet';

export type CaptionStyleCardId = 'none' | CaptionPhraseStyleId;

export const PHRASE_STYLE_LANGUAGE_TABS: readonly {
  id: PhraseStyleLanguageTab;
  label: string;
}[] = [
  { id: 'bn', label: 'Bangla' },
  { id: 'en', label: 'English' },
  { id: 'hi', label: 'Hindi' },
];

export const PHRASE_STYLE_SAMPLES: Record<
  PhraseStyleLanguageTab,
  readonly [string, string, string]
> = {
  bn: ['আজ', 'সুন্দর', 'দিন'],
  en: ['Love', 'this', 'day'],
  hi: ['मेरा', 'दिल', 'देखो'],
};

export const PHRASE_STYLE_CYCLE_MS = 1800;
export const PHRASE_STYLE_FRAME_INTERVAL_MS = 66; // ~15 fps
export const PHRASE_STYLE_STILL_ELAPSED_MS = 840; // word 1 mid-progress
const MAX_CARD_DPR = 1.5;

export function buildPhraseSampleWords(
  tab: PhraseStyleLanguageTab,
  elapsedMs: number
): FrameCaptionWord[] {
  const sample = PHRASE_STYLE_SAMPLES[tab];
  const safeT =
    ((elapsedMs % PHRASE_STYLE_CYCLE_MS) + PHRASE_STYLE_CYCLE_MS) %
    PHRASE_STYLE_CYCLE_MS;
  const stepMs = PHRASE_STYLE_CYCLE_MS / sample.length;
  const activeIdx = Math.min(sample.length - 1, Math.floor(safeT / stepMs));
  const activeProgress = Math.max(
    0,
    Math.min(1, (safeT - activeIdx * stepMs) / stepMs)
  );
  const phraseProgress = Math.max(0, Math.min(1, safeT / PHRASE_STYLE_CYCLE_MS));
  return sample.map((text, idx) => ({
    text,
    wordIndex: idx,
    progress: idx < activeIdx ? 1 : idx === activeIdx ? activeProgress : 0,
    active: idx === activeIdx,
    activePhraseIndex: activeIdx,
    phraseProgress,
  }));
}

interface StyleCardRecord {
  id: CaptionStyleCardId;
  canvas: HTMLCanvasElement;
  button: HTMLButtonElement;
}

interface DrawCardParams {
  canvas: HTMLCanvasElement;
  id: CaptionStyleCardId;
  tab: PhraseStyleLanguageTab;
  elapsedMs: number;
  currentLook?: CaptionLook;
  presetKey: string;
  previewReadyIds: ReadonlySet<string>;
  downloadedIds: ReadonlySet<string>;
}

function drawStyleCardCanvas({
  canvas,
  id,
  tab,
  elapsedMs,
  currentLook,
  presetKey,
  previewReadyIds,
  downloadedIds,
}: DrawCardParams): void {
  const rect = canvas.getBoundingClientRect();
  const cssW = Math.max(1, Math.round(rect.width || canvas.clientWidth || 148));
  const cssH = Math.max(1, Math.round(rect.height || canvas.clientHeight || 64));
  const dpr = Math.min(
    MAX_CARD_DPR,
    typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1
  );
  const pxW = Math.max(1, Math.round(cssW * dpr));
  const pxH = Math.max(1, Math.round(cssH * dpr));

  if (canvas.width !== pxW || canvas.height !== pxH) {
    canvas.width = pxW;
    canvas.height = pxH;
  }

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);

  const sample = PHRASE_STYLE_SAMPLES[tab];
  const fullText = sample.join(' ');
  const direction = detectTextDirection(fullText);
  const preset = getCaptionPreset(presetKey);

  if (id === 'none') {
    const wordText = sample[1];
    const baseLook: CaptionLook = {
      ...(currentLook ?? {}),
      box: 'none',
      anim: 'none',
    };
    const { fontFamily, fontWeight } = resolveFontConfig(
      preset,
      baseLook,
      wordText,
      tab
    );
    const fontPx = Math.max(14, Math.min(20, cssH * 0.28));
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, cssW, cssH);
    ctx.clip();
    ctx.direction = direction;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.miterLimit = 2;
    ctx.font = `${fontWeight} ${fontPx}px ${fontFamily}`;
    const maxW = cssW * 0.84;
    const measured = ctx.measureText(wordText).width;
    const fitPx = measured > maxW && measured > 0 ? Math.max(11, fontPx * (maxW / measured)) : fontPx;
    ctx.font = `${fontWeight} ${fitPx.toFixed(1)}px ${fontFamily}`;
    const strokeRatio = resolveCaptionStrokeRatio(preset, baseLook);
    if (strokeRatio > 0) {
      ctx.lineWidth = Math.max(1, fitPx * strokeRatio);
      ctx.strokeStyle = preset.strokeColor;
      ctx.strokeText(wordText, cssW * 0.5, cssH * 0.52);
    }
    ctx.fillStyle = preset.fillColor;
    ctx.fillText(wordText, cssW * 0.5, cssH * 0.52);
    ctx.restore();
    return;
  }

  const targetFontId: CaptionFontId = getPhraseStyleDefaultFontId(id, tab);
  const fontEntry = getCatalogFont(targetFontId);
  const cardLook: CaptionLook = {
    box: 'none',
    anim: 'none',
  };
  const baseFontCfg = resolveFontConfig(preset, cardLook, fullText, tab, id);
  const previewFamilyPrefix =
    fontEntry &&
    !fontEntry.builtIn &&
    !downloadedIds.has(targetFontId) &&
    previewReadyIds.has(targetFontId)
      ? `"${getPreviewFamilyName(fontEntry)}",`
      : '';
  const fontFamily = `${previewFamilyPrefix}${baseFontCfg.fontFamily}`;

  const baseFontPx =
    id === 'big_word'
      ? Math.max(17, Math.min(23, cssH * 0.34))
      : id === 'stack'
        ? Math.max(13, Math.min(16, cssH * 0.23))
        : Math.max(13, Math.min(17, cssH * 0.25));
  const strokeRatio = PHRASE_DEFAULT_STROKE_RATIO;
  const words = buildPhraseSampleWords(tab, elapsedMs);
  const cy = id === 'emoji_pop' ? cssH * 0.62 : cssH * 0.5;

  const secFontId = getPhraseStyleSecondaryFontId(id, tab);
  let secondaryFontFamily: string | undefined;
  let secondaryFontWeight: number | undefined;
  if (secFontId) {
    const secEntry = getCatalogFont(secFontId);
    const secBaseCfg = resolveFontConfig(preset, { ...cardLook, font: secFontId }, fullText, tab);
    const secPrefix =
      secEntry &&
      !secEntry.builtIn &&
      !downloadedIds.has(secFontId) &&
      previewReadyIds.has(secFontId)
        ? `"${getPreviewFamilyName(secEntry)}",`
        : '';
    secondaryFontFamily = `${secPrefix}${secBaseCfg.fontFamily}`;
    secondaryFontWeight = secBaseCfg.fontWeight;
  }

  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, cssW, cssH);
  ctx.clip();
  drawPhraseCaptions({
    ctx,
    words,
    phraseStyle: id,
    width: cssW,
    height: cssH,
    cx: cssW * 0.5,
    cy,
    baseFontPx,
    fontFamily,
    fontWeight: baseFontCfg.fontWeight,
    ...(secondaryFontFamily ? { secondaryFontFamily, secondaryFontWeight } : {}),
    normalFillColor: preset.fillColor,
    strokeRatio,
    direction,
    zoom: 1,
    rotationRad: 0,
    look: cardLook,
    popWindow: preset.popWindow,
    popStartScale: preset.popStartScale,
  });
  ctx.restore();
}

interface CaptionStylesPanelProps {
  globalPhraseStyle?: CaptionPhraseStyleId;
  words?: readonly CaptionWord[];
  activeLine: CaptionLine | null;
  currentLook?: CaptionLook;
  currentPresetKey: string;
  presetChoices: readonly CaptionPresetChoice[];
  captionText: string;
  usedScripts: readonly ScriptId[];
  projectLanguage?: string;
  disabled?: boolean;
  isVideoPlaying?: boolean;
  onApplyOps: (
    ops: CaptionEditOp[],
    summary: string,
    opts?: { showToast?: boolean; coalesceKey?: string }
  ) => void;
}

export function CaptionStylesPanel({
  globalPhraseStyle,
  words,
  activeLine,
  currentLook,
  currentPresetKey,
  presetChoices,
  captionText,
  usedScripts,
  projectLanguage,
  disabled = false,
  isVideoPlaying = false,
  onApplyOps,
}: CaptionStylesPanelProps) {
  const {
    scrollRoot,
    snap,
    isDragging: isSheetDragging,
    reducedMotion: reducedGfx,
    setSubHeaderEl,
    setScrollEl,
    setFooterEl,
  } = useCaptionStyleSheet();

  const [tab, setTab] = useState<PhraseStyleLanguageTab>(() =>
    resolveInitialPhraseStyleTab(projectLanguage, usedScripts)
  );
  const [applyToAll, setApplyToAll] = useState<boolean>(true);
  const [downloadedIds, setDownloadedIds] = useState<Set<string>>(() => new Set());
  const [previewReadyIds, setPreviewReadyIds] = useState<Set<string>>(() => new Set());
  const [downloadingStyleId, setDownloadingStyleId] =
    useState<CaptionPhraseStyleId | null>(null);
  const [errorState, setErrorState] = useState<{
    styleId: CaptionPhraseStyleId;
    fontName: string;
    message: string;
  } | null>(null);
  const [docHidden, setDocHidden] = useState<boolean>(() =>
    typeof document !== 'undefined' ? document.hidden : false
  );

  const cardsRef = useRef<Map<CaptionStyleCardId, StyleCardRecord>>(new Map());
  const visibleKeysRef = useRef<Set<CaptionStyleCardId>>(new Set());
  const startMsRef = useRef<number | null>(null);
  const lastFrameMsRef = useRef<number>(0);
  const mountedRef = useRef(true);
  const requestTokenRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Hydrate cached font IDs lazily when Caption Styles opens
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

  // Pause live previews whenever document goes into background
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const handleVisibility = () => {
      setDocHidden(document.hidden);
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, []);

  const getTargetFontIds = useCallback(
    (styleId: CaptionStyleCardId): CaptionFontId[] => {
      if (styleId === 'none') return ['standard'];
      const primary = getPhraseStyleDefaultFontId(styleId, tab);
      const secondary = getPhraseStyleSecondaryFontId(styleId, tab);
      if (secondary && secondary !== primary) return [primary, secondary];
      return [primary];
    },
    [tab]
  );

  const selectedStyle: CaptionStyleCardId = useMemo(() => {
    if (applyToAll) {
      return globalPhraseStyle ?? 'none';
    }
    if (activeLine && words) {
      const lineWord = words[activeLine.startWordIndex];
      return lineWord?.phraseStyle ?? globalPhraseStyle ?? 'none';
    }
    return globalPhraseStyle ?? 'none';
  }, [applyToAll, globalPhraseStyle, activeLine, words]);

  const drawSingleCard = useCallback(
    (rec: StyleCardRecord, elapsedMs: number) => {
      drawStyleCardCanvas({
        canvas: rec.canvas,
        id: rec.id,
        tab,
        elapsedMs,
        currentLook,
        presetKey: currentPresetKey,
        previewReadyIds,
        downloadedIds,
      });
    },
    [tab, currentLook, currentPresetKey, previewReadyIds, downloadedIds]
  );

  const warmPreviewFontForCard = useCallback(
    (styleId: CaptionStyleCardId) => {
      if (styleId === 'none') return;
      const targetFontIds = getTargetFontIds(styleId);
      const sampleText = PHRASE_STYLE_SAMPLES[tab].join(' ');
      for (const targetFontId of targetFontIds) {
        const entry: CatalogFontEntry | undefined = getCatalogFont(targetFontId);
        if (!entry || entry.builtIn || previewReadyIds.has(entry.id) || downloadedIds.has(entry.id)) {
          continue;
        }
        void ensurePreviewFontLoaded(entry, sampleText).then((ok) => {
          if (!mountedRef.current || !ok) return;
          setPreviewReadyIds((prev) => {
            if (prev.has(entry.id)) return prev;
            const next = new Set(prev);
            next.add(entry.id);
            return next;
          });
        });
      }
    },
    [getTargetFontIds, previewReadyIds, downloadedIds, tab]
  );

  // Paint still frame immediately & observe visible cards inside the scroll container
  useEffect(() => {
    const records = Array.from(cardsRef.current.values());
    if (records.length === 0) return;

    for (const rec of records) {
      drawSingleCard(rec, PHRASE_STYLE_STILL_ELAPSED_MS);
    }

    if (typeof IntersectionObserver === 'undefined') {
      const all = new Set<CaptionStyleCardId>();
      for (const rec of records) {
        all.add(rec.id);
        warmPreviewFontForCard(rec.id);
      }
      visibleKeysRef.current = all;
      return;
    }

    const visible = new Set<CaptionStyleCardId>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const id = (entry.target as HTMLElement).dataset.styleId as
            | CaptionStyleCardId
            | undefined;
          if (!id) continue;
          if (entry.isIntersecting) {
            visible.add(id);
            warmPreviewFontForCard(id);
          } else {
            visible.delete(id);
          }
        }
        visibleKeysRef.current = visible;
      },
      {
        root: scrollRoot,
        rootMargin: '20px 0px',
        threshold: 0.01,
      }
    );

    for (const rec of records) {
      observer.observe(rec.button);
    }

    return () => {
      observer.disconnect();
      visibleKeysRef.current.clear();
    };
  }, [tab, snap, scrollRoot, drawSingleCard, warmPreviewFontForCard]);

  // Single shared ~15fps requestAnimationFrame loop for visible animated cards.
  // In reducedMotion / low-end mode, show still frames and animate ONLY the selected card.
  useEffect(() => {
    if (docHidden || isVideoPlaying || isSheetDragging) return;

    if (reducedGfx && selectedStyle === 'none') {
      for (const rec of cardsRef.current.values()) {
        drawSingleCard(rec, PHRASE_STYLE_STILL_ELAPSED_MS);
      }
      return;
    }

    let rafId = 0;
    let cancelled = false;
    startMsRef.current = null;
    lastFrameMsRef.current = 0;

    const tick = (now: number) => {
      if (cancelled) return;
      if (startMsRef.current === null) {
        startMsRef.current = now;
      }

      if (
        lastFrameMsRef.current === 0 ||
        now - lastFrameMsRef.current >= PHRASE_STYLE_FRAME_INTERVAL_MS
      ) {
        lastFrameMsRef.current = now;
        const elapsed = now - startMsRef.current;
        const visible = visibleKeysRef.current;

        if (reducedGfx) {
          const rec = cardsRef.current.get(selectedStyle);
          if (rec && visible.has(rec.id)) {
            drawSingleCard(rec, elapsed);
          }
        } else {
          for (const rec of cardsRef.current.values()) {
            if (rec.id === 'none' || !visible.has(rec.id)) continue;
            drawSingleCard(rec, elapsed);
          }
        }
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      cancelled = true;
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [
    tab,
    docHidden,
    isVideoPlaying,
    isSheetDragging,
    reducedGfx,
    selectedStyle,
    drawSingleCard,
  ]);

  const registerCard = useCallback(
    (
      id: CaptionStyleCardId,
      button: HTMLButtonElement | null,
      canvas: HTMLCanvasElement | null
    ) => {
      if (button && canvas) {
        cardsRef.current.set(id, { id, button, canvas });
      } else {
        cardsRef.current.delete(id);
        visibleKeysRef.current.delete(id);
      }
    },
    []
  );

  const commitStyleSelection = useCallback(
    (targetId: CaptionStyleCardId) => {
      if (!applyToAll && !activeLine) return;
      const op: CaptionEditOp = applyToAll
        ? {
            op: 'phrase_style',
            phraseStyle: targetId === 'none' ? null : targetId,
            applyToAll: true,
          }
        : {
            op: 'phrase_style',
            phraseStyle: targetId === 'none' ? null : targetId,
            applyToAll: false,
            lineIndex: activeLine!.index,
            wordStartIndex: activeLine!.startWordIndex,
            wordEndIndex: activeLine!.endWordIndex,
          };
      // Deliberately omit coalesceKey so every style change is a single undo step
      onApplyOps([op], 'Caption phrase style', { showToast: false });
    },
    [applyToAll, activeLine, onApplyOps]
  );

  const handleCardTap = useCallback(
    async (targetId: CaptionStyleCardId) => {
      if (disabled) return;
      if (!applyToAll && !activeLine) return;
      setErrorState(null);

      if (targetId === 'none') {
        commitStyleSelection('none');
        return;
      }

      const missingEntries = getTargetFontIds(targetId)
        .map((fid) => getCatalogFont(fid))
        .filter(
          (entry): entry is CatalogFontEntry =>
            Boolean(entry && !entry.builtIn && !downloadedIds.has(entry.id))
        );
      if (missingEntries.length === 0) {
        commitStyleSelection(targetId);
        return;
      }

      const token = requestTokenRef.current + 1;
      requestTokenRef.current = token;
      setDownloadingStyleId(targetId);

      let currentEntry: CatalogFontEntry = missingEntries[0];
      try {
        const sampleJoined = PHRASE_STYLE_SAMPLES[tab].join(' ');
        const textToLoad = captionText.trim()
          ? `${captionText} ${sampleJoined}`
          : sampleJoined;
        const newlyDownloaded: string[] = [];
        for (const entry of missingEntries) {
          currentEntry = entry;
          const res = await ensureFontLoaded(entry.id, textToLoad, {
            projectLanguage: tab,
          });
          if (!mountedRef.current || requestTokenRef.current !== token) return;
          if (res.failedFont) {
            if (newlyDownloaded.length > 0) {
              setDownloadedIds((prev) => {
                const next = new Set(prev);
                for (const id of newlyDownloaded) next.add(id);
                return next;
              });
            }
            setErrorState({
              styleId: targetId,
              fontName: entry.name,
              message: `Could not load ${entry.name}. Check your connection and try again.`,
            });
            return;
          }
          newlyDownloaded.push(entry.id);
        }

        setDownloadedIds((prev) => {
          const next = new Set(prev);
          let changed = false;
          for (const id of newlyDownloaded) {
            if (!next.has(id)) {
              next.add(id);
              changed = true;
            }
          }
          return changed ? next : prev;
        });

        commitStyleSelection(targetId);
      } catch {
        if (!mountedRef.current || requestTokenRef.current !== token) return;
        setErrorState({
          styleId: targetId,
          fontName: currentEntry.name,
          message: `Could not load ${currentEntry.name}. Check your connection and try again.`,
        });
      } finally {
        if (mountedRef.current && requestTokenRef.current === token) {
          setDownloadingStyleId(null);
        }
      }
    },
    [
      disabled,
      applyToAll,
      activeLine,
      getTargetFontIds,
      downloadedIds,
      tab,
      captionText,
      commitStyleSelection,
    ]
  );

  const cards = useMemo(
    () => [
      { id: 'none' as const, label: 'None' },
      ...CAPTION_PHRASE_STYLE_IDS.map((id) => ({
        id: id as CaptionStyleCardId,
        label: CAPTION_PHRASE_STYLE_LABELS[id],
      })),
    ],
    []
  );

  const selectionBlocked = !applyToAll && !activeLine;

  return (
    <div
      role="tabpanel"
      aria-label="Caption styles"
      className="flex-1 min-h-0 flex flex-col relative"
    >
      {/* Sub-header: language tabs (left) + Bold preset button (right) */}
      <div
        ref={setSubHeaderEl}
        className="h-11 px-2.5 flex items-center justify-between gap-2 shrink-0"
      >
        <div
          role="tablist"
          aria-label="Style language"
          className="flex items-center justify-start gap-1 overflow-x-auto jx-ai-ideas-scroll min-w-0"
        >
          {PHRASE_STYLE_LANGUAGE_TABS.map((t) => {
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={active}
                disabled={disabled}
                onClick={() => setTab(t.id)}
                className={`min-h-[44px] px-2.5 text-[13px] font-semibold whitespace-nowrap shrink-0 disabled:opacity-40 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                  active ? 'text-[var(--jx-text)]' : 'text-[var(--jx-text-3)]'
                }`}
              >
                {t.label}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {presetChoices.map((preset) => {
            const selected = currentPresetKey === preset.key;
            return (
              <button
                key={preset.key}
                type="button"
                disabled={disabled}
                aria-pressed={selected}
                onClick={() =>
                  onApplyOps([{ op: 'style', preset: preset.key }], 'Caption style', {
                    showToast: false,
                    coalesceKey: 'cap_style',
                  })
                }
                className={`min-h-[44px] px-3 rounded-xl border text-[12.5px] font-semibold whitespace-nowrap disabled:opacity-40 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                  selected
                    ? 'bg-[var(--jx-surface-2)] text-[var(--jx-text)] border-[var(--jx-accent)]'
                    : 'bg-[var(--jx-surface-2)] text-[var(--jx-text-2)] border-[var(--jx-border)]'
                }`}
              >
                {preset.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Scrollable 2-column grid */}
      <div
        ref={setScrollEl}
        className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-3 pt-1.5 pb-3"
      >
        <div className="grid grid-cols-2 gap-2.5">
          {cards.map((card) => {
            const isSelected = selectedStyle === card.id;
            const isPhraseCard = card.id !== 'none';
            const isDownloading = isPhraseCard && downloadingStyleId === card.id;
            const needsDownload =
              isPhraseCard &&
              getTargetFontIds(card.id).some((fid) => {
                const entry = getCatalogFont(fid);
                return Boolean(entry && !entry.builtIn && !downloadedIds.has(entry.id));
              });

            return (
              <button
                key={card.id}
                type="button"
                data-style-id={card.id}
                disabled={disabled || selectionBlocked}
                aria-pressed={isSelected}
                aria-label={card.label}
                ref={(el) => {
                  const canvas = el?.querySelector('canvas') as HTMLCanvasElement | null;
                  registerCard(card.id, el, canvas);
                }}
                onClick={() => {
                  void handleCardTap(card.id);
                }}
                className={`relative min-h-[88px] p-1.5 rounded-xl border-2 bg-[var(--jx-surface-2)] flex flex-col items-center justify-between gap-1 disabled:opacity-40 jx-press overflow-hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                  isSelected ? 'border-[var(--jx-accent)]' : 'border-transparent'
                }`}
              >
                {isDownloading ? (
                  <span
                    aria-hidden="true"
                    className="absolute top-1.5 right-1.5 w-4 h-4 flex items-center justify-center pointer-events-none"
                  >
                    <Loader2
                      className="w-3.5 h-3.5 animate-spin text-[var(--jx-accent)]"
                      strokeWidth={2.25}
                    />
                  </span>
                ) : needsDownload ? (
                  <span
                    aria-hidden="true"
                    className="absolute top-1.5 right-1.5 w-4 h-4 flex items-center justify-center pointer-events-none"
                  >
                    <Download
                      className="w-3 h-3 text-[var(--jx-text-3)]"
                      strokeWidth={2}
                    />
                  </span>
                ) : null}

                <canvas
                  aria-hidden="true"
                  className="w-full h-[64px] block pointer-events-none"
                />

                <span
                  className={`text-[11.5px] leading-tight font-medium truncate max-w-full ${
                    isSelected ? 'text-[var(--jx-text)]' : 'text-[var(--jx-text-2)]'
                  }`}
                >
                  {card.label}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Inline download error bar (when a style font fails to download) */}
      {errorState && (
        <div
          role="alert"
          className="shrink-0 mx-3 mt-1 rounded-lg bg-[var(--jx-page)] border border-[var(--jx-border)] pl-2.5 pr-1 min-h-[44px] flex items-center justify-between gap-2"
        >
          <div className="flex items-center gap-1.5 min-w-0">
            <AlertCircle className="w-3.5 h-3.5 text-[#EF4444] shrink-0" strokeWidth={2} />
            <p className="text-[11px] leading-tight text-[var(--jx-text)] truncate">
              {errorState.message}
            </p>
          </div>
          <button
            type="button"
            disabled={disabled || downloadingStyleId === errorState.styleId}
            onClick={() => {
              void handleCardTap(errorState.styleId);
            }}
            className="shrink-0 min-h-[44px] px-2.5 text-[11.5px] font-semibold text-[var(--jx-accent)] whitespace-nowrap disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] rounded-md"
          >
            Retry
          </button>
        </div>
      )}

      {/* Pinned footer row: Apply to all checkbox (checked by default) */}
      <div
        ref={setFooterEl}
        className="shrink-0 border-t border-[var(--jx-border)] px-3.5 bg-[var(--jx-surface)] flex items-center justify-between gap-2 will-change-transform"
        style={{
          minHeight: 'calc(48px + env(safe-area-inset-bottom))',
          paddingBottom: 'env(safe-area-inset-bottom)',
        }}
      >
        <label className="min-h-[44px] inline-flex items-center gap-2.5 cursor-pointer select-none text-[13px] font-medium text-[var(--jx-text)]">
          <input
            type="checkbox"
            checked={applyToAll}
            disabled={disabled}
            onChange={(e) => setApplyToAll(e.target.checked)}
            className="w-4 h-4 rounded accent-[var(--jx-accent)] cursor-pointer"
          />
          <span>Apply to all</span>
        </label>

        {!applyToAll && !activeLine && (
          <span className="text-[11.5px] text-[var(--jx-text-3)] whitespace-nowrap">
            Select a caption first
          </span>
        )}
      </div>
    </div>
  );
}
