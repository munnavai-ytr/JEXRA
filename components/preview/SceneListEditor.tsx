'use client';

import { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Loader2,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { SceneDocument, SceneItem } from '@/lib/sceneSchema';
import { getSceneStartTimes } from '@/src/lib/renderer';

interface SceneListEditorProps {
  sceneDoc: SceneDocument;
  currentTime: number;
  regeneratingIndex: number | null;
  onJumpToTime: (timeSec: number) => void;
  onUpdateScene: (index: number, updated: SceneItem) => void;
  onMoveScene: (index: number, direction: -1 | 1) => void;
  onDeleteScene: (index: number) => void;
  onRegenerateScene: (index: number) => void;
}

export function SceneListEditor({
  sceneDoc,
  currentTime,
  regeneratingIndex,
  onJumpToTime,
  onUpdateScene,
  onMoveScene,
  onDeleteScene,
  onRegenerateScene,
}: SceneListEditorProps) {
  const [expandedIdx, setExpandedIdx] = useState<number | null>(0);
  const [visibleLimit, setVisibleLimit] = useState(20);
  const startTimes = useMemo(() => getSceneStartTimes(sceneDoc), [sceneDoc]);

  const activeSceneIdx = useMemo(() => {
    for (let i = startTimes.length - 1; i >= 0; i--) {
      if (currentTime >= startTimes[i] - 0.01) return i;
    }
    return 0;
  }, [startTimes, currentTime]);

  const visibleScenes = useMemo(() => {
    if (sceneDoc.scenes.length <= visibleLimit) {
      return sceneDoc.scenes.map((scene, idx) => ({ scene, idx }));
    }
    const start = Math.max(0, Math.min(activeSceneIdx - 5, sceneDoc.scenes.length - visibleLimit));
    return sceneDoc.scenes
      .slice(start, start + visibleLimit)
      .map((scene, offset) => ({ scene, idx: start + offset }));
  }, [sceneDoc.scenes, visibleLimit, activeSceneIdx]);

  const handleTextChange = (
    sceneIdx: number,
    layerId: string,
    newText: string
  ) => {
    const scene = sceneDoc.scenes[sceneIdx];
    const nextLayers = scene.layers.map((layer) =>
      layer.id === layerId ? { ...layer, text: newText } : layer
    );
    onUpdateScene(sceneIdx, { ...scene, layers: nextLayers });
  };

  const handleDurationChange = (sceneIdx: number, rawVal: string) => {
    const num = Number(rawVal);
    if (!Number.isFinite(num)) return;
    const clamped = Math.min(60, Math.max(1.5, num));
    const scene = sceneDoc.scenes[sceneIdx];
    onUpdateScene(sceneIdx, { ...scene, duration: clamped });
  };

  const handleNarrationChange = (sceneIdx: number, narration: string) => {
    const scene = sceneDoc.scenes[sceneIdx];
    onUpdateScene(sceneIdx, { ...scene, narration });
  };

  return (
    <section
      aria-label="Scene timeline editor"
      className="rounded-[20px] bg-white dark:bg-[#13141a] border border-zinc-200 dark:border-white/[0.08] p-4 sm:p-5 space-y-4 shadow-sm"
    >
      <div className="flex items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-display font-semibold text-zinc-900 dark:text-zinc-50">
            Scenes
          </h3>
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            Tap any scene to jump the preview, or edit text and timing inline.
          </p>
        </div>
        <span className="text-xs font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
          {sceneDoc.scenes.length} total
        </span>
      </div>

      <div className="space-y-3">
        {visibleScenes.map(({ scene, idx }) => {
          const isCurrent = idx === activeSceneIdx;
          const isExpanded = expandedIdx === idx;
          const isRegenerating = regeneratingIndex === idx;
          const textLayers = scene.layers.filter((l) => l.type === 'text');
          const primaryText =
            textLayers[0]?.text || scene.narration || `Scene ${idx + 1}`;

          return (
            <div
              key={scene.id}
              className={`rounded-2xl border transition-colors ${
                isCurrent
                  ? 'bg-zinc-50 dark:bg-[#191b24] border-[#F5C451]/60'
                  : 'bg-zinc-50/60 dark:bg-[#0d0e13] border-zinc-200 dark:border-white/[0.07]'
              }`}
            >
              {/* Row Header: tap to jump + expand */}
              <div className="p-3 sm:p-3.5 flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onJumpToTime(startTimes[idx] ?? 0);
                    setExpandedIdx(isExpanded ? null : idx);
                  }}
                  className="flex-1 min-h-[44px] flex items-center gap-3 text-left min-w-0"
                >
                  <div
                    className={`w-8 h-8 rounded-xl text-xs font-mono font-bold flex items-center justify-center shrink-0 ${
                      isCurrent
                        ? 'jexra-gradient text-zinc-950'
                        : 'bg-zinc-200/80 dark:bg-white/[0.07] text-zinc-700 dark:text-zinc-300'
                    }`}
                  >
                    {idx + 1}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                      {primaryText}
                    </p>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400 font-mono tabular-nums">
                      {startTimes[idx].toFixed(1)}s · {scene.duration.toFixed(1)}s ·{' '}
                      {scene.transitionOut.type}
                    </p>
                  </div>
                </button>

                {/* Reorder & Delete Controls */}
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    disabled={idx === 0}
                    onClick={() => onMoveScene(idx, -1)}
                    aria-label={`Move scene ${idx + 1} up`}
                    className="min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center text-zinc-500 hover:text-zinc-900 dark:hover:text-white disabled:opacity-30"
                  >
                    <ArrowUp className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    disabled={idx === sceneDoc.scenes.length - 1}
                    onClick={() => onMoveScene(idx, 1)}
                    aria-label={`Move scene ${idx + 1} down`}
                    className="min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center text-zinc-500 hover:text-zinc-900 dark:hover:text-white disabled:opacity-30"
                  >
                    <ArrowDown className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    disabled={sceneDoc.scenes.length <= 1}
                    onClick={() => onDeleteScene(idx)}
                    aria-label={`Delete scene ${idx + 1}`}
                    className="min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center text-zinc-400 hover:text-rose-500 disabled:opacity-30"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Inline Editor Body */}
              {isExpanded && (
                <div className="px-3.5 pb-4 pt-2 border-t border-zinc-200/80 dark:border-white/[0.06] space-y-3">
                  {/* Text Layers Inline Edit */}
                  {textLayers.map((layer, lIdx) => (
                    <div key={layer.id}>
                      <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                        On-Screen Text {textLayers.length > 1 ? lIdx + 1 : ''}
                      </label>
                      <input
                        type="text"
                        value={layer.text ?? ''}
                        onChange={(e) =>
                          handleTextChange(idx, layer.id, e.target.value)
                        }
                        className="w-full min-h-[44px] rounded-xl bg-white dark:bg-[#09090b] border border-zinc-200 dark:border-white/[0.1] px-3 text-sm text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-[#F5C451]/60"
                      />
                    </div>
                  ))}

                  {/* Narration & Duration */}
                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                    <div className="sm:col-span-3">
                      <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                        Voice-Over Narration (future audio)
                      </label>
                      <input
                        type="text"
                        value={scene.narration}
                        onChange={(e) => handleNarrationChange(idx, e.target.value)}
                        placeholder="Narration line for this scene..."
                        className="w-full min-h-[44px] rounded-xl bg-white dark:bg-[#09090b] border border-zinc-200 dark:border-white/[0.1] px-3 text-sm text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-[#F5C451]/60"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                        Duration (s)
                      </label>
                      <input
                        type="number"
                        min={1.5}
                        max={60}
                        step={0.5}
                        value={scene.duration}
                        onChange={(e) => handleDurationChange(idx, e.target.value)}
                        className="w-full min-h-[44px] rounded-xl bg-white dark:bg-[#09090b] border border-zinc-200 dark:border-white/[0.1] px-3 text-sm font-mono tabular-nums text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-[#F5C451]/60"
                      />
                    </div>
                  </div>

                  {/* Regenerate This Scene */}
                  <div className="pt-1 flex justify-end">
                    <button
                      type="button"
                      disabled={isRegenerating}
                      onClick={() => onRegenerateScene(idx)}
                      className="min-h-[44px] px-4 py-2 rounded-xl bg-zinc-200/70 dark:bg-white/[0.08] hover:bg-zinc-200 dark:hover:bg-white/[0.14] text-xs font-semibold text-zinc-900 dark:text-zinc-100 inline-flex items-center gap-2 transition-colors disabled:opacity-60"
                    >
                      {isRegenerating ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <RefreshCw className="w-3.5 h-3.5 text-[#F5C451]" />
                      )}
                      <span>
                        {isRegenerating ? 'Regenerating...' : 'Regenerate this scene'}
                      </span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {sceneDoc.scenes.length > visibleLimit && (
        <button
          type="button"
          onClick={() => setVisibleLimit(sceneDoc.scenes.length)}
          className="w-full min-h-[44px] rounded-xl bg-zinc-100 dark:bg-white/[0.06] hover:bg-zinc-200 dark:hover:bg-white/[0.1] text-xs font-medium text-zinc-700 dark:text-zinc-300 transition-colors"
        >
          Show all {sceneDoc.scenes.length} scenes
        </button>
      )}
    </section>
  );
}
