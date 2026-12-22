'use client';

import React, { useEffect, useId, useRef, useState } from 'react';
import { ArrowLeftRight, Check, Lock, Sparkles, Trash2, UserPen, X } from 'lucide-react';
import {
  CAST_LOOKS,
  HOUR_LABELS,
  clampHourForSet,
  getCastLook,
  getFilmSet,
  listFilmSets,
} from '@/lib/film/castLooks';
import type {
  CharRole,
  FilmCharacter,
  FilmHour,
  FilmScene,
  FilmSetId,
} from '@/lib/film/types';
import { CastAvatar } from './CastAvatar';

export function useSheetBehavior(
  panelRef: React.RefObject<HTMLDivElement | null>,
  onClose: () => void
) {
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const prevOverflow = document.body.style.overflow;
    const prevFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    document.body.style.overflow = 'hidden';

    const panel = panelRef.current;
    panel?.focus();

    const getFocusables = (): HTMLElement[] => {
      if (!panel) return [];
      return Array.from(
        panel.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )
      ).filter((el) => el.offsetParent !== null);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCloseRef.current();
        return;
      }
      if (e.key === 'Tab' && panel) {
        const list = getFocusables();
        if (list.length === 0) {
          e.preventDefault();
          panel.focus();
          return;
        }
        const first = list[0];
        const last = list[list.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = prevOverflow;
      prevFocused?.focus();
    };
  }, [panelRef]);
}

export function SheetBackdrop({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement | null>(null);
  useSheetBehavior(panelRef, onClose);

  return (
    <div
      className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4 jx-backdrop-enter"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="w-full max-w-md max-h-[86dvh] overscroll-contain rounded-t-[24px] sm:rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] flex flex-col overflow-hidden outline-none jx-sheet-enter"
      >
        <div className="px-5 py-3.5 border-b border-[var(--jx-border)] flex items-center justify-between gap-2 shrink-0">
          <h2
            id={titleId}
            className="text-base font-display font-semibold text-[var(--jx-text)] truncate leading-[1.65] py-0.5"
          >
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="min-w-[44px] min-h-[44px] -mr-2 rounded-xl flex items-center justify-center text-[var(--jx-text-2)] hover:bg-[var(--jx-surface-2)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto overscroll-contain px-5 py-4">{children}</div>
      </div>
    </div>
  );
}

// ── Add Character Sheet ──────────────────────────────────────────────────

function AddCharacterForm({
  existing,
  autoAi,
  onAdd,
  onClose,
}: {
  existing: readonly FilmCharacter[];
  autoAi: boolean;
  onAdd: (input: { name: string; role: CharRole; lookId?: string }) => string | null;
  onClose: () => void;
}) {
  const [name, setName] = useState('');
  const [role, setRole] = useState<CharRole>('main');
  const firstFreeLook =
    CAST_LOOKS.find((l) => !existing.some((c) => c.lookId === l.id))?.id ?? 'auto';
  const [selectedLook, setSelectedLook] = useState<string>(autoAi ? 'auto' : firstFreeLook);
  const [error, setError] = useState<string | null>(null);

  const takenBy = new Map<string, string>();
  existing.forEach((c) => takenBy.set(c.lookId, c.name));

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const err = onAdd({
      name,
      role,
      lookId: selectedLook === 'auto' ? undefined : selectedLook,
    });
    if (err) {
      setError(err);
      return;
    }
    onClose();
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="space-y-1.5">
        <label htmlFor="add-char-name" className="text-xs font-semibold text-[var(--jx-text)]">
          Character name
        </label>
        <input
          id="add-char-name"
          type="text"
          maxLength={40}
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setError(null);
          }}
          placeholder="e.g. Rahim or রহিম"
          className="w-full min-h-[44px] px-3.5 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-sm text-[var(--jx-text)] placeholder:text-[var(--jx-text-2)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
        />
      </div>

      <div className="space-y-1.5">
        <span className="block text-xs font-semibold text-[var(--jx-text)]">Role</span>
        <div className="grid grid-cols-2 gap-2">
          {(['main', 'supporting'] as const).map((r) => (
            <button
              key={r}
              type="button"
              aria-pressed={role === r}
              onClick={() => {
                setRole(r);
                setError(null);
              }}
              className={`min-h-[44px] px-3 rounded-xl border text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                role === r
                  ? 'bg-[var(--jx-accent)]/15 border-[var(--jx-accent)] text-[var(--jx-text)]'
                  : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text-2)]'
              }`}
            >
              {r === 'main' ? 'Main' : 'Supporting'}
            </button>
          ))}
        </div>
      </div>

      <div className="space-y-2">
        <span className="block text-xs font-semibold text-[var(--jx-text)]">Look</span>
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            aria-pressed={selectedLook === 'auto'}
            onClick={() => setSelectedLook('auto')}
            className={`min-h-[56px] px-3 py-2 rounded-xl border text-left flex items-center gap-2.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
              selectedLook === 'auto'
                ? 'bg-[var(--jx-accent)]/15 border-[var(--jx-accent)]'
                : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)]'
            }`}
          >
            <div className="w-10 h-10 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] flex items-center justify-center shrink-0">
              <Sparkles className="w-4 h-4 text-[var(--jx-accent)]" />
            </div>
            <div className="min-w-0">
              <span className="block text-xs font-semibold text-[var(--jx-text)] truncate">
                Let AI choose
              </span>
              <span className="block text-xs text-[var(--jx-text-2)] truncate">
                Best free look
              </span>
            </div>
          </button>

          {CAST_LOOKS.map((look) => {
            const owner = takenBy.get(look.id);
            const active = selectedLook === look.id;
            return (
              <button
                key={look.id}
                type="button"
                disabled={Boolean(owner)}
                aria-pressed={active}
                onClick={() => setSelectedLook(look.id)}
                className={`min-h-[56px] px-2.5 py-2 rounded-xl border text-left flex items-center gap-2.5 transition-colors disabled:opacity-45 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                  active
                    ? 'bg-[var(--jx-accent)]/15 border-[var(--jx-accent)]'
                    : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)]'
                }`}
              >
                <CastAvatar lookId={look.id} size="sm" />
                <div className="min-w-0">
                  <span className="block text-xs font-semibold text-[var(--jx-text)] truncate">
                    {look.label}
                  </span>
                  {owner && (
                    <span className="block text-[11px] text-[var(--jx-text-2)] truncate leading-[1.5]">
                      Used by {owner}
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {error && (
        <p role="alert" className="text-xs text-rose-500 leading-[1.45]">
          {error}
        </p>
      )}

      <div className="sticky bottom-0 -mx-5 px-5 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] bg-[var(--jx-surface)] border-t border-[var(--jx-border)]">
        <button
          type="submit"
          className="w-full min-h-[46px] rounded-xl jexra-gradient text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
        >
          Add character
        </button>
      </div>
    </form>
  );
}

export function AddCharacterSheet({
  open,
  existing,
  autoAi,
  onAdd,
  onClose,
}: {
  open: boolean;
  existing: readonly FilmCharacter[];
  autoAi: boolean;
  onAdd: (input: { name: string; role: CharRole; lookId?: string }) => string | null;
  onClose: () => void;
}) {
  if (!open) return null;
  return (
    <SheetBackdrop title="Add character" onClose={onClose}>
      <AddCharacterForm existing={existing} autoAi={autoAi} onAdd={onAdd} onClose={onClose} />
    </SheetBackdrop>
  );
}

// ── Change Look Sheet (supports swapping looks cleanly) ──────────────────

export function ChangeLookSheet({
  character,
  allCharacters,
  onPickLook,
  onClose,
}: {
  character: FilmCharacter | null;
  allCharacters: readonly FilmCharacter[];
  onPickLook: (characterId: string, lookId: string) => void;
  onClose: () => void;
}) {
  if (!character) return null;

  return (
    <SheetBackdrop title={`Look for ${character.name}`} onClose={onClose}>
      <div className="space-y-2.5 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
        <p className="text-xs text-[var(--jx-text-2)] leading-[1.5]">
          Each character keeps a distinct look. Picking a look used by someone else swaps both looks cleanly.
        </p>
        <div className="space-y-2">
          {CAST_LOOKS.map((look) => {
            const isCurrent = character.lookId === look.id;
            const holder = allCharacters.find(
              (c) => c.id !== character.id && c.lookId === look.id
            );
            return (
              <button
                key={look.id}
                type="button"
                aria-pressed={isCurrent}
                onClick={() => {
                  onPickLook(character.id, look.id);
                  onClose();
                }}
                className={`w-full min-h-[60px] px-3 py-2 rounded-2xl border flex items-center gap-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                  isCurrent
                    ? 'bg-[var(--jx-accent)]/15 border-[var(--jx-accent)]'
                    : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] hover:border-[var(--jx-accent)]/40'
                }`}
              >
                <CastAvatar lookId={look.id} size="sm" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="text-sm font-semibold text-[var(--jx-text)] truncate">
                      {look.label}
                    </span>
                    {isCurrent && character.lookLocked && (
                      <Lock className="w-3 h-3 text-[var(--jx-accent)] shrink-0" />
                    )}
                  </div>
                  <p className="text-xs text-[var(--jx-text-2)] truncate leading-[1.5]">
                    {holder ? `Swap with ${holder.name}` : look.blurb}
                  </p>
                </div>
                {isCurrent ? (
                  <Check className="w-4 h-4 text-[var(--jx-accent)] shrink-0" />
                ) : holder ? (
                  <ArrowLeftRight className="w-4 h-4 text-[var(--jx-text-2)] shrink-0" />
                ) : null}
              </button>
            );
          })}
        </div>
      </div>
    </SheetBackdrop>
  );
}

// ── Character Actions Sheet (Rename / Role / Look / Remove) ──────────────

function CharacterActionsInner({
  character,
  canRemove,
  onOpenChangeLook,
  onPatch,
  onRemove,
  onClose,
}: {
  character: FilmCharacter;
  canRemove: boolean;
  onOpenChangeLook: (char: FilmCharacter) => void;
  onPatch: (id: string, patch: { name?: string; role?: CharRole }) => string | null;
  onRemove: (id: string) => void;
  onClose: () => void;
}) {
  const [nameInput, setNameInput] = useState(character.name);
  const [error, setError] = useState<string | null>(null);
  const look = getCastLook(character.lookId);

  const handleRename = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = nameInput.trim();
    if (!trimmed) {
      setError('Enter a character name.');
      return;
    }
    const err = onPatch(character.id, { name: trimmed });
    if (err) {
      setError(err);
      return;
    }
    onClose();
  };

  return (
    <div className="space-y-4 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
      <div className="flex items-center gap-3 p-3 rounded-2xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)]">
        <CastAvatar lookId={character.lookId} size="md" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-[var(--jx-text)] truncate leading-[1.65] py-0.5">
            {character.name}
          </p>
          <p className="text-xs text-[var(--jx-text-2)] truncate">
            {look.label} · {character.role === 'main' ? 'Main' : 'Supporting'}
          </p>
        </div>
      </div>

      <form onSubmit={handleRename} className="space-y-2">
        <label htmlFor="rename-char-input" className="text-xs font-semibold text-[var(--jx-text)]">
          Rename character
        </label>
        <div className="flex items-center gap-2">
          <input
            id="rename-char-input"
            type="text"
            maxLength={40}
            value={nameInput}
            onChange={(e) => {
              setNameInput(e.target.value);
              setError(null);
            }}
            className="flex-1 min-w-0 min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-sm text-[var(--jx-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          />
          <button
            type="submit"
            disabled={!nameInput.trim() || nameInput.trim() === character.name}
            className="min-h-[44px] px-4 rounded-xl jexra-gradient text-xs font-semibold disabled:opacity-45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            Save
          </button>
        </div>
      </form>

      {error && (
        <p role="alert" className="text-xs text-rose-500 leading-[1.45]">
          {error}
        </p>
      )}

      <div className="space-y-2">
        <button
          type="button"
          onClick={() => {
            onClose();
            onOpenChangeLook(character);
          }}
          className="w-full min-h-[46px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-sm font-medium text-[var(--jx-text)] flex items-center gap-2.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
        >
          <UserPen className="w-4 h-4 text-[var(--jx-accent)]" />
          Change look
        </button>

        <button
          type="button"
          onClick={() => {
            const err = onPatch(character.id, {
              role: character.role === 'main' ? 'supporting' : 'main',
            });
            if (err) {
              setError(err);
              return;
            }
            onClose();
          }}
          className="w-full min-h-[46px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-sm font-medium text-[var(--jx-text)] flex items-center gap-2.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
        >
          <ArrowLeftRight className="w-4 h-4 text-[var(--jx-text-2)]" />
          {character.role === 'main' ? 'Move to Supporting' : 'Make Main character'}
        </button>

        <button
          type="button"
          disabled={!canRemove}
          onClick={() => {
            onRemove(character.id);
            onClose();
          }}
          className="w-full min-h-[46px] px-4 rounded-xl border border-rose-500/30 bg-rose-500/10 text-sm font-medium text-rose-600 dark:text-rose-300 flex items-center gap-2.5 disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
        >
          <Trash2 className="w-4 h-4" />
          {canRemove ? 'Remove character' : 'Keep at least 1 character'}
        </button>
      </div>
    </div>
  );
}

export function CharacterActionsSheet({
  character,
  canRemove,
  onOpenChangeLook,
  onPatch,
  onRemove,
  onClose,
}: {
  character: FilmCharacter | null;
  canRemove: boolean;
  onOpenChangeLook: (char: FilmCharacter) => void;
  onPatch: (id: string, patch: { name?: string; role?: CharRole }) => string | null;
  onRemove: (id: string) => void;
  onClose: () => void;
}) {
  if (!character) return null;
  return (
    <SheetBackdrop title={character.name} onClose={onClose}>
      <CharacterActionsInner
        character={character}
        canRemove={canRemove}
        onOpenChangeLook={onOpenChangeLook}
        onPatch={onPatch}
        onRemove={onRemove}
        onClose={onClose}
      />
    </SheetBackdrop>
  );
}

// ── Scene Detail / Location Sheet ────────────────────────────────────────

function SceneDetailInner({
  scene,
  onChangeLocation,
  onClose,
}: {
  scene: FilmScene;
  onChangeLocation: (sceneId: string, setId: FilmSetId, hour: FilmHour) => void;
  onClose: () => void;
}) {
  const [setId, setSetId] = useState<FilmSetId>(scene.setId);
  const [hour, setHour] = useState<FilmHour>(scene.hour);
  const meta = getFilmSet(setId);

  const handleSetPick = (nextSetId: FilmSetId) => {
    setSetId(nextSetId);
    setHour((prev) => clampHourForSet(nextSetId, prev));
  };

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <span className="block text-xs font-semibold text-[var(--jx-text)]">Location</span>
        <div className="space-y-2">
          {listFilmSets().map((s) => {
            const active = setId === s.id;
            return (
              <button
                key={s.id}
                type="button"
                aria-pressed={active}
                onClick={() => handleSetPick(s.id)}
                className={`w-full min-h-[56px] px-3.5 py-2.5 rounded-2xl border text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                  active
                    ? 'bg-[var(--jx-accent)]/15 border-[var(--jx-accent)]'
                    : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-[var(--jx-text)]">{s.name}</span>
                  {active && <Check className="w-4 h-4 text-[var(--jx-accent)] shrink-0" />}
                </div>
                <p className="text-xs text-[var(--jx-text-2)] mt-0.5 leading-[1.45]">
                  {s.blurb}
                </p>
              </button>
            );
          })}
        </div>
      </div>

      <div className="space-y-2">
        <span className="block text-xs font-semibold text-[var(--jx-text)]">Time of day</span>
        <div className="grid grid-cols-3 gap-2">
          {meta.hours.map((h) => (
            <button
              key={h}
              type="button"
              aria-pressed={hour === h}
              onClick={() => setHour(h)}
              className={`min-h-[44px] px-2 rounded-xl border text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                hour === h
                  ? 'bg-[var(--jx-accent)]/15 border-[var(--jx-accent)] text-[var(--jx-text)]'
                  : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text-2)]'
              }`}
            >
              {HOUR_LABELS[h]}
            </button>
          ))}
        </div>
      </div>

      <div className="sticky bottom-0 -mx-5 px-5 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] bg-[var(--jx-surface)] border-t border-[var(--jx-border)]">
        <button
          type="button"
          onClick={() => {
            onChangeLocation(scene.id, setId, clampHourForSet(setId, hour));
            onClose();
          }}
          className="w-full min-h-[46px] rounded-xl jexra-gradient text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
        >
          Save scene location
        </button>
      </div>
    </div>
  );
}

export function SceneDetailSheet({
  scene,
  onChangeLocation,
  onClose,
}: {
  scene: FilmScene | null;
  onChangeLocation: (sceneId: string, setId: FilmSetId, hour: FilmHour) => void;
  onClose: () => void;
}) {
  if (!scene) return null;
  return (
    <SheetBackdrop title={scene.title} onClose={onClose}>
      <SceneDetailInner scene={scene} onChangeLocation={onChangeLocation} onClose={onClose} />
    </SheetBackdrop>
  );
}
