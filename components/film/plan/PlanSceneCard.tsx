'use client';

import React, { memo, useState } from 'react';
import {
  Camera,
  ChevronDown,
  ChevronRight,
  Focus,
  Layers,
  MapPin,
  Maximize2,
  Package,
  RefreshCw,
  Square,
} from 'lucide-react';
import { HOUR_LABELS, getCastLook, getFilmSet } from '@/lib/film/castLooks';
import {
  FILM_PLAN_LIMITS,
  formatTimestamp,
  type FilmCharacter,
  type FilmScene,
  type Lang,
  type PlannedShot,
  type ScenePlan,
} from '@/lib/film/types';
import type { ShotSpec } from '@/lib/shortkit/spec/schema';
import { CastAvatar } from '../characters/CastAvatar';

const FRAMING_WORD: Record<ShotSpec['framing'], string> = {
  wide: 'Wide',
  medium: 'Medium',
  close: 'Close',
  extreme: 'Extreme',
  drone: 'Drone',
  ots: 'Over shoulder',
};

const MOVE_WORD: Record<ShotSpec['move'], string> = {
  push: 'Push in',
  pull: 'Pull out',
  arcL: 'Arc left',
  arcR: 'Arc right',
  drift: 'Drift',
  shake: 'Shake',
  truckL: 'Truck left',
  truckR: 'Truck right',
  craneUp: 'Crane up',
  craneDown: 'Crane down',
  zoomIn: 'Zoom in',
  zoomOut: 'Zoom out',
  dutch: 'Dutch tilt',
  handheld: 'Handheld',
  orbit: 'Orbit',
  punch: 'Punch in',
  dollyZoom: 'Dolly zoom',
};

function FramingIcon({ framing }: { framing: ShotSpec['framing'] }) {
  if (framing === 'wide' || framing === 'drone') return <Maximize2 className="w-3.5 h-3.5 shrink-0" />;
  if (framing === 'close' || framing === 'extreme') return <Focus className="w-3.5 h-3.5 shrink-0" />;
  return <Square className="w-3.5 h-3.5 shrink-0" />;
}

const ShotRow = memo(function ShotRow({
  shot,
  specShot,
  propTypesById,
  speakerChar,
  disabled,
  language,
  onOpenShot,
}: {
  shot: PlannedShot;
  specShot?: ShotSpec;
  propTypesById?: Map<string, string>;
  speakerChar?: FilmCharacter;
  disabled?: boolean;
  language?: Lang;
  onOpenShot: (index: number) => void;
}) {
  const [expandedText, setExpandedText] = useState(false);
  const framing = specShot?.framing ?? 'medium';
  const move = specShot?.move ?? 'drift';
  const bnLang = language === 'bn' ? 'bn' : undefined;

  return (
    <div className="rounded-xl bg-[var(--jx-surface-2)]/55 border border-[var(--jx-border)] px-3 py-2.5 flex items-start gap-2.5">
      <button
        type="button"
        disabled={disabled}
        onClick={() => onOpenShot(shot.i)}
        className="flex items-start gap-2.5 min-w-0 flex-1 text-left disabled:opacity-65 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] rounded-lg"
      >
        <div className="shrink-0 w-10 text-center space-y-0.5 pt-0.5">
          <p className="text-xs font-display font-bold text-[var(--jx-text)] tabular-nums leading-none">
            #{shot.i + 1}
          </p>
          <p className="text-[11px] text-[var(--jx-text-2)] tabular-nums leading-none">
            {shot.seconds.toFixed(1)}s
          </p>
        </div>

        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex items-center flex-wrap gap-1.5 text-[11px]">
            <span className="inline-flex items-center gap-1 rounded-md bg-[var(--jx-surface)] border border-[var(--jx-border)] px-1.5 py-0.5 font-semibold text-[var(--jx-text)]">
              <FramingIcon framing={framing} />
              {FRAMING_WORD[framing]}
            </span>

            {speakerChar ? (
              <span className="inline-flex items-center gap-1 rounded-md bg-[var(--jx-surface)] border border-[var(--jx-border)] px-1.5 py-0.5 font-medium text-[var(--jx-text)] max-w-[160px]">
                <CastAvatar lookId={speakerChar.lookId} size="sm" className="w-4 h-4 rounded-sm shrink-0" />
                <span lang={bnLang} className="leading-[1.65] py-0.5 line-clamp-2 break-words">
                  {speakerChar.name}
                </span>
              </span>
            ) : (
              <span className="inline-flex items-center rounded-md bg-[var(--jx-surface)] border border-[var(--jx-border)] px-1.5 py-0.5 font-medium text-[var(--jx-text-2)]">
                Narration
              </span>
            )}

            <span className="inline-flex items-center gap-1 rounded-md bg-[var(--jx-surface)] border border-[var(--jx-border)] px-1.5 py-0.5 font-medium text-[var(--jx-text-2)]">
              <Camera className="w-3 h-3 shrink-0" />
              {MOVE_WORD[move]}
            </span>

            {specShot?.acts.some((a) => a.to && propTypesById?.has(a.to)) && (
              <span className="inline-flex items-center gap-1 rounded-md bg-[var(--jx-surface)] border border-[var(--jx-border)] px-1.5 py-0.5 font-medium text-[var(--jx-text-2)]">
                <Package className="w-3 h-3 text-[var(--jx-accent)] shrink-0" />
                {specShot.acts
                  .filter((a) => a.to && propTypesById?.has(a.to))
                  .map((a) => propTypesById!.get(a.to!)!)
                  .slice(0, 1)
                  .join(', ')}
              </span>
            )}

            {specShot?.insert && specShot.insert.length > 0 && (
              <span className="inline-flex items-center gap-1 rounded-md bg-[var(--jx-surface)] border border-[var(--jx-border)] px-1.5 py-0.5 font-medium text-[var(--jx-text-2)]">
                <Layers className="w-3 h-3 text-[var(--jx-accent)] shrink-0" />
                {specShot.insert[0].id}
              </span>
            )}
          </div>

          <p
            lang={bnLang}
            onClick={(e) => {
              if (shot.text.length > 60) {
                e.stopPropagation();
                setExpandedText((v) => !v);
              }
            }}
            className={`text-xs text-[var(--jx-text)] leading-[1.65] py-0.5 break-words ${
              expandedText ? '' : 'line-clamp-2'
            }`}
          >
            {shot.text || '—'}
          </p>
        </div>
      </button>
    </div>
  );
});

export interface PlanSceneCardProps {
  sceneIndex: number;
  scenePlan: ScenePlan;
  sceneMeta?: FilmScene;
  characters: FilmCharacter[];
  language?: Lang;
  expanded: boolean;
  replanning: boolean;
  busyAny: boolean;
  staleForScene: boolean;
  canAiReplan: boolean;
  onToggleExpand: (sceneId: string) => void;
  onOpenShot: (sceneId: string, shotIndex: number) => void;
  onReplanScene: (sceneId: string, note: string) => void;
  onUseBasicScene: (sceneId: string) => void;
  onOpenChangeLocation: (sceneId: string) => void;
}

export const PlanSceneCard = memo(function PlanSceneCard({
  sceneIndex,
  scenePlan,
  sceneMeta,
  characters,
  language,
  expanded,
  replanning,
  busyAny,
  staleForScene,
  canAiReplan,
  onToggleExpand,
  onOpenShot,
  onReplanScene,
  onUseBasicScene,
  onOpenChangeLocation,
}: PlanSceneCardProps) {
  const [noteOpen, setNoteOpen] = useState(false);
  const [note, setNote] = useState(scenePlan.note ?? '');

  const bnLang = language === 'bn' ? 'bn' : undefined;
  const charById = new Map(characters.map((c) => [c.id, c]));
  const propTypesById = new Map((scenePlan.spec?.props ?? []).map((p) => [p.id, p.prop]));
  const setMeta = getFilmSet(sceneMeta?.setId ?? 'town-street');
  const namedSlots = scenePlan.cast.filter((s) => !s.extra);
  const extraCount = scenePlan.cast.filter((s) => s.extra).length;

  return (
    <article
      id={`plan-scene-${scenePlan.sceneId}`}
      className={`rounded-[20px] bg-[var(--jx-surface)] border overflow-hidden transition-colors ${
        staleForScene ? 'border-amber-500/45' : 'border-[var(--jx-border)]'
      }`}
    >
      {/* Header button */}
      <button
        type="button"
        onClick={() => onToggleExpand(scenePlan.sceneId)}
        aria-expanded={expanded}
        className="w-full min-h-[60px] px-4 py-3.5 text-left flex items-start justify-between gap-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
      >
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex items-center flex-wrap gap-2">
            <span
              aria-hidden="true"
              className="w-2.5 h-2.5 rounded-full shrink-0"
              style={{ backgroundColor: setMeta.accentColor }}
            />
            <h3 lang={bnLang} className="text-sm font-display font-semibold text-[var(--jx-text)] leading-[1.65] py-0.5 break-words">
              {sceneIndex + 1}. {sceneMeta?.title || `Scene ${sceneIndex + 1}`}
            </h3>
            {scenePlan.status === 'basic' && (
              <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30">
                Basic camera plan
              </span>
            )}
            {scenePlan.edited && (
              <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-[var(--jx-surface-2)] text-[var(--jx-text-2)] border border-[var(--jx-border)]">
                Edited
              </span>
            )}
            {staleForScene && (
              <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30">
                Location changed
              </span>
            )}
          </div>

          <div className="flex items-center flex-wrap gap-x-2 gap-y-1 text-xs text-[var(--jx-text-2)]">
            <span className="inline-flex items-center gap-1">
              <MapPin className="w-3 h-3 text-[var(--jx-accent)] shrink-0" />
              {setMeta.name}
            </span>
            <span>·</span>
            <span>{HOUR_LABELS[sceneMeta?.hour ?? 'afternoon']}</span>
            <span>·</span>
            <span className="tabular-nums">
              {formatTimestamp(scenePlan.start)}–{formatTimestamp(scenePlan.end)}
            </span>
            <span>·</span>
            <span className="tabular-nums">{scenePlan.skeleton.length} shots</span>
          </div>

          <div className="flex items-center flex-wrap gap-2 pt-0.5">
            {namedSlots.map((slot) => {
              const ch = slot.characterId ? charById.get(slot.characterId) : undefined;
              const label = ch?.name ?? getCastLook(slot.castId).label;
              return (
                <span
                  key={slot.localId}
                  className="inline-flex items-center gap-1.5 text-xs text-[var(--jx-text)]"
                >
                  <CastAvatar lookId={slot.castId} size="sm" className="w-5 h-5 rounded-md shrink-0" />
                  <span lang={bnLang} className="leading-[1.65] py-0.5 line-clamp-2 break-words max-w-[130px]">
                    {label}
                  </span>
                </span>
              );
            })}
            {extraCount > 0 && (
              <span className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[var(--jx-text-2)]">
                +{extraCount} {extraCount === 1 ? 'extra' : 'extras'}
              </span>
            )}
          </div>
        </div>

        <span className="pt-1 text-[var(--jx-text-2)] shrink-0">
          {expanded ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
        </span>
      </button>

      {/* Smooth CSS grid-rows accordion body */}
      <div
        className={`grid transition-[grid-template-rows] duration-200 motion-reduce:transition-none ${
          expanded ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'
        }`}
      >
        <div className="overflow-hidden">
          <div className="px-4 pb-4 pt-1 border-t border-[var(--jx-border)] space-y-3">
            {scenePlan.status === 'pending' || replanning ? (
              <div className="space-y-2 py-2" aria-label="Planning scene">
                <div className="h-14 rounded-xl bg-[var(--jx-surface-2)] animate-pulse" />
                <div className="h-14 rounded-xl bg-[var(--jx-surface-2)] animate-pulse" />
              </div>
            ) : (
              <>
                {scenePlan.issues && scenePlan.issues.length > 0 && (scenePlan.status === 'basic' || scenePlan.status === 'error') && (
                  <p className="rounded-xl bg-amber-500/10 border border-amber-500/25 px-3 py-2 text-xs text-amber-800 dark:text-amber-300 leading-[1.5]">
                    {scenePlan.issues[0]}
                  </p>
                )}

                <div className="space-y-2">
                  {scenePlan.skeleton.map((sh) => (
                    <ShotRow
                      key={sh.i}
                      shot={sh}
                      specShot={scenePlan.spec?.shots[sh.i]}
                      propTypesById={propTypesById}
                      speakerChar={sh.speakerId ? charById.get(sh.speakerId) : undefined}
                      disabled={busyAny}
                      language={language}
                      onOpenShot={(idx) => onOpenShot(scenePlan.sceneId, idx)}
                    />
                  ))}
                </div>
              </>
            )}

            {/* Inline note input when user wants to re-plan with direction */}
            {noteOpen && (
              <div className="space-y-2 rounded-xl bg-[var(--jx-surface-2)]/60 border border-[var(--jx-border)] p-3">
                <label
                  htmlFor={`replan-note-${scenePlan.sceneId}`}
                  className="block text-xs font-semibold text-[var(--jx-text-2)]"
                >
                  Direction note (optional)
                </label>
                <input
                  id={`replan-note-${scenePlan.sceneId}`}
                  type="text"
                  maxLength={FILM_PLAN_LIMITS.maxNoteChars}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="e.g. more action, calmer close-ups"
                  className="w-full min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs text-[var(--jx-text)] placeholder:text-[var(--jx-text-2)]/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                />
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={busyAny || !canAiReplan}
                    onClick={() => {
                      setNoteOpen(false);
                      onReplanScene(scenePlan.sceneId, note.trim());
                    }}
                    className="flex-1 min-h-[44px] px-3 rounded-xl jexra-gradient text-xs font-semibold disabled:opacity-45"
                  >
                    {staleForScene ? 'Update scene' : 'Re-plan scene'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setNoteOpen(false)}
                    className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)]"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}

            {/* Card action row */}
            <div className="space-y-1.5 pt-1">
              {busyAny && !replanning && (
                <p className="text-[11px] text-[var(--jx-text-2)]">
                  Wait until planning finishes to edit shots or change locations.
                </p>
              )}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={busyAny}
                  onClick={() => setNoteOpen((v) => !v)}
                  className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] inline-flex items-center gap-1.5 disabled:opacity-45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${replanning ? 'animate-spin' : ''}`} />
                  {staleForScene ? 'Update scene' : 'Re-plan this scene'}
                </button>
                <button
                  type="button"
                  disabled={busyAny}
                  onClick={() => onUseBasicScene(scenePlan.sceneId)}
                  className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] disabled:opacity-45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                >
                  Basic plan
                </button>
                <button
                  type="button"
                  disabled={busyAny}
                  onClick={() => onOpenChangeLocation(scenePlan.sceneId)}
                  className="min-h-[44px] px-3 rounded-xl text-xs font-semibold text-[var(--jx-accent)] hover:underline disabled:opacity-45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                >
                  Change location
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </article>
  );
});
