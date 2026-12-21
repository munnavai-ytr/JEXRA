// Assembles ShortSpec from editor-owned skeleton/cast and LLM director creative choices.
import { getCatalog } from '../../shortkit/spec/catalog.ts';
import { normalizeSpec } from '../../shortkit/spec/normalize.ts';
import { LIMITS, type ShortSpec, type ShotSpec } from '../../shortkit/spec/schema.ts';
import { basicDirect, graphemeSlice, pickSpacedStartAnchors } from './basic.ts';
import type { DirectorOutput } from './schema.ts';
import type { CastSlot, FilmHour, FilmSetId, Lang, PlannedShot } from '../types.ts';

const NEXT_FRAMING: Record<ShotSpec['framing'], ShotSpec['framing']> = {
  wide: 'medium',
  medium: 'close',
  close: 'wide',
  extreme: 'medium',
  drone: 'wide',
  ots: 'medium',
};

export interface AssembleSpecInput {
  sceneId?: string;
  title?: string;
  seconds: number;
  skeleton: PlannedShot[];
  cast: CastSlot[];
  director: DirectorOutput;
  setId: FilmSetId;
  hour: FilmHour;
  language: Lang;
}

export function assembleSpec(input: AssembleSpecInput): {
  spec: ShortSpec;
  fixed: string[];
} {
  const { skeleton, cast, director, setId, hour, language, seconds } = input;
  const fixed: string[] = [];

  const catalog = getCatalog();
  const setMeta = catalog.sets.find((s) => s.id === setId) ?? catalog.sets[0];
  const validAnchorIds = new Set(setMeta.anchors.map((a) => a.id));
  const anchorPos = new Map(setMeta.anchors.map((a) => [a.id, a.pos]));
  const castLocalIds = new Set(cast.map((c) => c.localId));
  const fallbackStarts = pickSpacedStartAnchors(setId, cast.length);

  // Build valid distinct start anchors (>= 1 m apart when possible)
  const usedStartPos: Array<readonly [number, number]> = [];
  const usedStartIds = new Set<string>();
  const castEntries = cast.map((slot, idx) => {
    const requested = director.starts[slot.localId];
    const reqPos = requested && validAnchorIds.has(requested) ? anchorPos.get(requested) : undefined;
    const farEnough =
      reqPos !== undefined &&
      !usedStartIds.has(requested) &&
      usedStartPos.every((p) => Math.hypot(reqPos[0] - p[0], reqPos[2] - p[1]) >= 1.0);

    let chosen = fallbackStarts[idx] ?? fallbackStarts[0] ?? 'center';
    if (requested && farEnough && reqPos) {
      chosen = requested;
    } else {
      if (requested && requested !== chosen) {
        fixed.push(`Adjusted start anchor for ${slot.localId} to avoid overlap.`);
      }
      // Pick first unused fallback anchor far enough
      const alt = fallbackStarts.find((fid) => {
        if (usedStartIds.has(fid)) return false;
        const fp = anchorPos.get(fid);
        if (!fp) return false;
        return usedStartPos.every((p) => Math.hypot(fp[0] - p[0], fp[2] - p[1]) >= 1.0);
      });
      if (alt) chosen = alt;
    }

    const finalPos = anchorPos.get(chosen);
    if (finalPos) usedStartPos.push([finalPos[0], finalPos[2]]);
    usedStartIds.add(chosen);

    return {
      id: slot.localId,
      castId: slot.castId,
      start: chosen,
    };
  });

  // Fallback director spec for filling missing shots
  const basicFallback = basicDirect({
    sceneId: input.sceneId,
    title: input.title,
    skeleton,
    cast,
    setId,
    hour,
    language,
    seconds,
  });

  const dirShotByIndex = new Map<number, DirectorOutput['shots'][number]>();
  for (const ds of director.shots) {
    if (!dirShotByIndex.has(ds.i) && ds.i >= 0 && ds.i < skeleton.length) {
      dirShotByIndex.set(ds.i, ds);
    }
  }

  const localByCharId = new Map<string, string>();
  for (const slot of cast) {
    if (slot.characterId) localByCharId.set(slot.characterId, slot.localId);
  }

  let whipCount = 0;
  const shots: ShotSpec[] = skeleton.map((sh, idx) => {
    const dir = dirShotByIndex.get(idx);
    const fb = basicFallback.shots[idx];

    if (!dir) {
      fixed.push(`Shot ${idx}: filled missing direction from basic camera plan.`);
    }

    let framing = dir?.framing ?? fb.framing;
    const side = dir?.side ?? fb.side ?? 'center';
    const height = dir?.height ?? fb.height ?? 'eye';
    const move = dir?.move ?? fb.move;

    // Transition: shot 0 is always cut; enforce maxWhips
    let transition: ShotSpec['transition'] = idx === 0 ? 'cut' : (dir?.transition ?? 'cut');
    if (idx > 0 && transition === 'whip') {
      whipCount += 1;
      if (whipCount > LIMITS.maxWhips) {
        transition = 'cut';
        fixed.push(`Shot ${idx}: switched extra whip transition to cut.`);
      }
    }

    // Focus: validate against group / localId / anchorId
    let focus = dir?.focus ?? fb.focus;
    if (focus !== 'group' && !castLocalIds.has(focus) && !validAnchorIds.has(focus)) {
      focus = fb.focus;
      fixed.push(`Shot ${idx}: replaced unknown focus with ${focus}.`);
    }

    // Dialogue ownership: code always owns lines and speaker
    const speakerLocal =
      sh.kind === 'dialogue' && sh.speakerId ? localByCharId.get(sh.speakerId) : undefined;
    const lineText = speakerLocal ? graphemeSlice(sh.text, LIMITS.maxLineChars) : '';
    const line: ShotSpec['line'] =
      speakerLocal && lineText.length > 0
        ? { actor: speakerLocal, text: lineText, at: 0.04 }
        : undefined;

    // Dialogue focus fix when framing != wide
    if (speakerLocal && framing !== 'wide' && focus !== speakerLocal && focus !== 'group') {
      focus = speakerLocal;
      fixed.push(`Shot ${idx}: focused speaker ${speakerLocal} for dialogue.`);
    }

    // Acts: keep only acts referencing cast members in this scene
    const acts = (dir?.acts ?? fb.acts).filter((a) => castLocalIds.has(a.actor)).slice(0, LIMITS.maxActsPerShot);

    // Validate optional OTS "from"
    let from: string | undefined;
    if (framing === 'ots') {
      if (
        cast.length >= 2 &&
        dir?.from &&
        castLocalIds.has(dir.from) &&
        dir.from !== focus
      ) {
        from = dir.from;
      } else {
        framing = 'medium';
        fixed.push(`Shot ${idx}: switched invalid ots framing to medium.`);
      }
    }

    // Sanitize optional fx (max 2, strip invalid "on" refs)
    let fx: ShotSpec['fx'];
    if (dir?.fx && dir.fx.length > 0) {
      const cleaned = dir.fx.slice(0, LIMITS.maxFxPerShot).map((item) => {
        if (item.on !== undefined && !castLocalIds.has(item.on) && !validAnchorIds.has(item.on)) {
          fixed.push(`Shot ${idx}: removed unknown fx target "${item.on}" on ${item.id}.`);
          const { on: _dropped, ...rest } = item;
          void _dropped;
          return rest;
        }
        return item;
      });
      if (cleaned.length > 0) fx = cleaned;
    }

    // Avoid repeating framing twice in a row
    if (idx > 0) {
      const prevFraming = dirShotByIndex.get(idx - 1)?.framing ?? basicFallback.shots[idx - 1]?.framing;
      if (prevFraming && framing === prevFraming) {
        framing = NEXT_FRAMING[framing];
        if (framing !== 'ots') from = undefined;
        fixed.push(`Shot ${idx}: varied consecutive framing to ${framing}.`);
      }
    }

    return {
      // Code owns exact shot duration
      seconds: sh.seconds,
      framing,
      focus,
      ...(from ? { from } : {}),
      side,
      height,
      move,
      transition,
      acts,
      ...(line ? { line } : {}),
      ...(fx ? { fx } : {}),
    };
  });

  // Final framing-run pass on assembled shots
  for (let i = 1; i < shots.length; i += 1) {
    if (shots[i].framing === shots[i - 1].framing) {
      shots[i].framing = NEXT_FRAMING[shots[i].framing];
    }
  }

  const rawSpec: ShortSpec = {
    version: 1,
    title: graphemeSlice(input.title || `Scene ${input.sceneId || '1'}`, LIMITS.maxTitle) || 'Scene',
    language,
    setId,
    hour,
    seconds,
    cast: castEntries,
    shots,
  };

  const normalized = normalizeSpec(rawSpec);
  for (const iss of normalized.fixed) {
    fixed.push(iss.message);
  }

  return {
    spec: normalized.spec,
    fixed,
  };
}
