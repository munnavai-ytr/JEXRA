'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { createLabStudioStage, detectWebGLAvailable, type StudioStageHandle } from '@/lib/lab/characterRender';
import { hydrateLabCharacters, removeCustomCharacterFromStore } from '@/lib/lab/hydrate';
import {
  BODY_PRESETS,
  EXPRESSION_IDS,
  EXPRESSION_META,
  applyExpression,
  getCharacterDef,
  type CharacterDef,
  type ExpressionId,
} from '@/lib/shortkit/library';
import { LabOwnerGate } from './LabOwnerGate';
import { LabTopBar } from './LabTopBar';

function collectSwatches(def: CharacterDef): Array<{ label: string; color: string }> {
  const list: Array<{ label: string; color: string }> = [
    { label: 'Skin', color: def.style.skin },
    { label: 'Primary', color: def.style.stripeA },
    { label: 'Secondary', color: def.style.stripeB },
    { label: 'Bandana', color: def.style.bandana },
  ];
  if (def.style.hat) list.push({ label: 'Hat', color: def.style.hat.color });
  if (def.style.hair) list.push({ label: 'Hair', color: def.style.hair.color });
  if (def.style.coatTail) list.push({ label: 'Coat', color: def.style.coatTail.color });
  return list;
}

function CharacterViewerInner({ characterId }: { characterId: string }) {
  const router = useRouter();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageRef = useRef<StudioStageHandle | null>(null);
  const turnRef = useRef(0.28);
  const draggingRef = useRef(false);
  const lastXRef = useRef(0);
  const expressionRef = useRef<ExpressionId>('neutral');
  const defRef = useRef<CharacterDef | null>(null);

  const [loading, setLoading] = useState(true);
  const [def, setDef] = useState<CharacterDef | null>(null);
  const [expression, setExpression] = useState<ExpressionId>('neutral');
  const [contextLost, setContextLost] = useState(false);
  const [webglUnavailable, setWebglUnavailable] = useState(false);
  const [retryTick, setRetryTick] = useState(0);
  const [jsonOpen, setJsonOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const loadDef = useCallback(() => {
    void hydrateLabCharacters().then(() => {
      const found = getCharacterDef(characterId) ?? null;
      setDef(found);
      defRef.current = found;
      setLoading(false);
    });
  }, [characterId]);

  useEffect(() => {
    loadDef();
  }, [loadDef]);

  useEffect(() => {
    expressionRef.current = expression;
  }, [expression]);

  useEffect(() => {
    defRef.current = def;
  }, [def]);

  // Single WebGL context lifecycle for the 3D viewer
  useEffect(() => {
    if (!def) return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    if (!detectWebGLAvailable()) {
      queueMicrotask(() => setWebglUnavailable(true));
      return;
    }

    let stage: StudioStageHandle | null = null;
    try {
      stage = createLabStudioStage({
        width: 480,
        height: 540,
        canvas,
        label: `lab-viewer:${def.id}`,
        onContextLost: () => setContextLost(true),
      });
      stageRef.current = stage;
      queueMicrotask(() => setContextLost(false));
    } catch {
      queueMicrotask(() => setWebglUnavailable(true));
      return;
    }

    let rafId = 0;
    const t0 = performance.now();

    const loop = (now: number) => {
      const curDef = defRef.current;
      const curStage = stageRef.current;
      if (!curDef || !curStage) return;
      const sec = (now - t0) / 1000;
      const sway = Math.sin(sec * 1.45) * 0.25;
      const activeFace = applyExpression(
        curDef.face,
        expressionRef.current,
        curDef.expressions?.[expressionRef.current]
      );
      curStage.renderCharacterFrame(curDef, activeFace, turnRef.current, sway, 0.06);
      rafId = requestAnimationFrame(loop);
    };

    rafId = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(rafId);
      stageRef.current = null;
      stage?.dispose();
    };
  }, [def, retryTick]);

  const jsonText = useMemo(() => (def ? JSON.stringify(def, null, 2) : ''), [def]);
  const swatches = useMemo(() => (def ? collectSwatches(def) : []), [def]);

  const handleCopyJson = async () => {
    if (!jsonText) return;
    try {
      await navigator.clipboard.writeText(jsonText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleDelete = async () => {
    if (!def || def.source !== 'custom') return;
    await removeCustomCharacterFromStore(def.id);
    router.replace('/lab/characters');
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    draggingRef.current = true;
    lastXRef.current = e.clientX;
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!draggingRef.current) return;
    const dx = e.clientX - lastXRef.current;
    lastXRef.current = e.clientX;
    turnRef.current += dx * 0.012;
  };

  const onPointerUp = () => {
    draggingRef.current = false;
  };

  if (loading) {
    return (
      <div className="max-w-3xl mx-auto space-y-4 pb-[calc(7rem+env(safe-area-inset-bottom))] sm:pb-12">
        <LabTopBar title="Character" backHref="/lab/characters" backLabel="Back to Characters" />
        <div className="rounded-[22px] bg-[var(--jx-surface)] border border-[var(--jx-border)] h-80 animate-pulse" />
      </div>
    );
  }

  if (!def) {
    return (
      <div className="max-w-3xl mx-auto space-y-4 pb-[calc(7rem+env(safe-area-inset-bottom))] sm:pb-12">
        <LabTopBar title="Not found" backHref="/lab/characters" backLabel="Back to Characters" />
        <div className="rounded-[22px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-8 text-center space-y-2">
          <p className="text-sm font-semibold text-[var(--jx-text)]">
            Character &ldquo;{characterId}&rdquo; was not found.
          </p>
          <p className="text-xs text-[var(--jx-text-2)]">
            It may have been removed or not imported yet.
          </p>
        </div>
      </div>
    );
  }

  const bodySpec = BODY_PRESETS[def.body];

  return (
    <div className="max-w-3xl mx-auto space-y-4 pb-[calc(7rem+env(safe-area-inset-bottom))] sm:pb-12">
      <LabTopBar
        title={def.name}
        subtitle={`${def.id} · ${def.source}`}
        backHref="/lab/characters"
        backLabel="Back to Characters"
        onPackChanged={loadDef}
      />

      {/* 3D Viewer Stage */}
      <div className="relative mx-auto w-full max-w-[360px] aspect-[8/9] rounded-[24px] overflow-hidden bg-[#E9E5DF] border border-[var(--jx-border)]">
        <canvas
          ref={canvasRef}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          className="w-full h-full block touch-none cursor-grab active:cursor-grabbing"
          aria-label={`3D preview of ${def.name}. Drag horizontally to rotate.`}
        />

        <span className="pointer-events-none absolute bottom-2.5 left-1/2 -translate-x-1/2 rounded-lg bg-black/55 px-2.5 py-1 text-[11px] font-medium text-white/90">
          Drag to rotate
        </span>

        {webglUnavailable && (
          <div className="absolute inset-0 bg-[var(--jx-surface)]/95 p-6 flex items-center justify-center text-center text-sm text-[var(--jx-text-2)]">
            WebGL preview is unavailable on this browser. You can still inspect swatches, body preset, and JSON below.
          </div>
        )}

        {contextLost && (
          <div className="absolute inset-0 bg-black/80 p-6 flex flex-col items-center justify-center text-center gap-3">
            <p className="text-sm font-semibold text-white">Graphics paused on this phone.</p>
            <button
              type="button"
              onClick={() => setRetryTick((n) => n + 1)}
              className="min-h-[44px] px-4 rounded-xl jexra-gradient text-xs font-semibold flex items-center gap-2"
            >
              <RefreshCw className="w-4 h-4" />
              <span>Retry viewer</span>
            </button>
          </div>
        )}
      </div>

      {/* Expression chips */}
      <section className="rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xs font-semibold text-[var(--jx-text)] uppercase tracking-wide">
            Expressions
          </h2>
          <span className="text-[11px] text-[var(--jx-text-2)] truncate">
            {EXPRESSION_META[expression].note}
          </span>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {EXPRESSION_IDS.map((exprId) => (
            <button
              key={exprId}
              type="button"
              onClick={() => setExpression(exprId)}
              className={`min-h-[40px] px-3 rounded-xl text-xs font-semibold border transition-colors ${
                expression === exprId
                  ? 'jexra-gradient border-transparent'
                  : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text)] hover:border-[var(--jx-accent)]/50'
              }`}
            >
              {EXPRESSION_META[exprId].label}
            </button>
          ))}
        </div>
      </section>

      {/* Details: blurb, body preset, swatches */}
      <section className="rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-4">
        <p className="text-sm text-[var(--jx-text)] leading-[1.6]">{def.blurb}</p>

        <div className="grid grid-cols-2 gap-3 text-xs">
          <div className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3">
            <p className="text-[var(--jx-text-3)]">Body preset (read-only)</p>
            <p className="font-semibold text-[var(--jx-text)] mt-0.5">
              {bodySpec.label} ({bodySpec.width.toFixed(2)} × {bodySpec.size.toFixed(2)})
            </p>
          </div>
          <div className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3">
            <p className="text-[var(--jx-text-3)]">Tags</p>
            <p className="font-semibold text-[var(--jx-text)] mt-0.5">
              {def.tags.length > 0 ? def.tags.join(', ') : 'None'}
            </p>
          </div>
        </div>

        <div className="space-y-2">
          <p className="text-xs font-semibold text-[var(--jx-text-2)]">Colours</p>
          <div className="flex flex-wrap gap-2">
            {swatches.map((s) => (
              <div
                key={`${s.label}-${s.color}`}
                className="flex items-center gap-2 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-2.5 py-1.5 text-xs"
              >
                <span
                  className="w-4 h-4 rounded-md border border-black/20 shrink-0"
                  style={{ backgroundColor: s.color }}
                />
                <span className="text-[var(--jx-text-2)]">{s.label}</span>
                <span className="font-mono text-[11px] text-[var(--jx-text)]">{s.color}</span>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Collapsible read-only JSON */}
      <section className="rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] overflow-hidden">
        <div className="flex items-center justify-between px-4 py-2">
          <button
            type="button"
            onClick={() => setJsonOpen((o) => !o)}
            className="min-h-[44px] flex-1 flex items-center gap-2 text-xs font-semibold text-[var(--jx-text)] text-left"
          >
            {jsonOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            <span>Character JSON (v{def.version})</span>
          </button>
          <button
            type="button"
            onClick={() => void handleCopyJson()}
            className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] inline-flex items-center gap-1.5"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copied ? 'Copied' : 'Copy'}</span>
          </button>
        </div>
        {jsonOpen && (
          <pre className="max-h-80 overflow-auto px-4 pb-4 text-[11px] font-mono text-[var(--jx-text-2)] leading-[1.5]">
            {jsonText}
          </pre>
        )}
      </section>

      {/* Delete custom character */}
      {def.source === 'custom' && (
        <section className="rounded-[20px] bg-[var(--jx-surface)] border border-rose-500/25 p-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-[var(--jx-text-2)] leading-[1.5]">
            {confirmDelete
              ? 'Remove this custom character from local storage?'
              : 'Custom character stored locally in Engine Lab.'}
          </p>
          {confirmDelete ? (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="min-h-[44px] px-3.5 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleDelete()}
                className="min-h-[44px] px-3.5 rounded-xl bg-rose-600 text-white text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Confirm delete</span>
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              className="min-h-[44px] px-3.5 rounded-xl bg-rose-500/10 border border-rose-500/25 text-xs font-semibold text-rose-500 inline-flex items-center gap-1.5"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Delete</span>
            </button>
          )}
        </section>
      )}
    </div>
  );
}

export function CharacterViewer({ characterId }: { characterId: string }) {
  return (
    <LabOwnerGate>
      <CharacterViewerInner characterId={characterId} />
    </LabOwnerGate>
  );
}
