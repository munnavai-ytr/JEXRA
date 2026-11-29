import { CharacterSpec } from '@/lib/characters';
import {
  normalizeAndClampSceneDocument,
  SceneDocument,
  SceneItem,
  SceneTransition,
} from '@/lib/sceneSchema';
import { SetName } from '@/lib/sets';
import { validateCastSpecs } from '@/lib/templates/character2d';
import { AspectRatio, VideoResolution } from '@/lib/types';
import { DirectorLookId, getLook, paletteForKit } from './looks';
import {
  adaptSlotsForShot,
  extractTextFromSlots,
  getShot,
  isTextOnlyShot,
  pickSimilarShotId,
} from './shotLibrary';

export type DirectorPlannedShot =
  | {
      kind: 'library';
      shotId: string;
      slots: Record<string, unknown>;
      set?: SetName;
      narration: string;
      fallbackText: string;
    }
  | {
      kind: 'custom';
      scene: SceneItem;
      narration: string;
      fallbackText: string;
    };

export interface EditorAssembleInput {
  title: string;
  language: string;
  look: DirectorLookId;
  cast?: CharacterSpec[];
  targetSeconds: number;
  aspect: AspectRatio;
  resolution: VideoResolution;
  width: number;
  height: number;
  uploadedImageId?: string;
  plannedShots: DirectorPlannedShot[];
}

export interface EditorAssembleResult {
  sceneDoc: SceneDocument;
  shotsPerKit: Record<string, number>;
  customShotsCount: number;
}

function getShotKit(shot: DirectorPlannedShot): string {
  if (shot.kind === 'custom') return 'custom';
  return shot.shotId.split('.')[0] || 'kinetic';
}

function estimateShotTextLength(shot: DirectorPlannedShot): number {
  if (shot.kind === 'custom') {
    let chars = shot.narration.length;
    for (const l of shot.scene.layers) {
      if (l.type === 'text' && l.text) chars += l.text.length;
      if (l.type === 'bubble' && l.text) chars += l.text.length;
    }
    return chars;
  }
  const text = extractTextFromSlots(shot.slots);
  return Math.max(text.length, Math.round(shot.narration.length * 0.8));
}

function applyVarietyRules(
  shots: DirectorPlannedShot[],
  language: string,
  cast?: CharacterSpec[]
): DirectorPlannedShot[] {
  const result = [...shots];
  const charCtx = cast ? { cast } : undefined;

  for (let i = 0; i < result.length; i++) {
    const current = result[i];
    if (current.kind === 'custom') continue;

    const prev1 = i > 0 ? result[i - 1] : null;
    const prev2 = i > 1 ? result[i - 2] : null;

    const sameAsPrev =
      prev1 && prev1.kind === 'library' && prev1.shotId === current.shotId;

    const curKit = getShotKit(current);
    const sameKit3x =
      prev1 &&
      prev2 &&
      getShotKit(prev1) === curKit &&
      getShotKit(prev2) === curKit;

    // Count occurrences of current.shotId in last 5 shots (window of 6 ending at i)
    let countInWindow = 0;
    for (let j = Math.max(0, i - 5); j < i; j++) {
      const other = result[j];
      if (other.kind === 'library' && other.shotId === current.shotId) {
        countInWindow += 1;
      }
    }
    const tooFrequentInWindow = countInWindow >= 2;

    if (sameAsPrev || sameKit3x || tooFrequentInWindow) {
      const forbiddenShots = new Set<string>();
      if (prev1?.kind === 'library') forbiddenShots.add(prev1.shotId);
      for (let j = Math.max(0, i - 5); j < i; j++) {
        const other = result[j];
        if (other.kind === 'library') {
          let c = 0;
          for (let m = Math.max(0, i - 5); m < i; m++) {
            const x = result[m];
            if (x.kind === 'library' && x.shotId === other.shotId) c += 1;
          }
          if (c >= 2) forbiddenShots.add(other.shotId);
        }
      }

      const forbiddenKits = new Set<string>();
      if (prev1 && prev2 && getShotKit(prev1) === getShotKit(prev2)) {
        forbiddenKits.add(getShotKit(prev1));
      }

      const altShotId = pickSimilarShotId(current.shotId, forbiddenShots, forbiddenKits);
      if (
        altShotId !== current.shotId &&
        (isTextOnlyShot(current.shotId) || getShot(current.shotId)?.similarShots.includes(altShotId))
      ) {
        const adapted = adaptSlotsForShot(
          current.slots,
          altShotId,
          current.fallbackText,
          charCtx
        );
        result[i] = {
          kind: 'library',
          shotId: adapted.shotId,
          slots: adapted.slots,
          set: current.set,
          narration: current.narration,
          fallbackText: current.fallbackText,
        };
      } else if (altShotId !== current.shotId) {
        const adapted = adaptSlotsForShot(
          current.slots,
          altShotId,
          current.fallbackText,
          charCtx
        );
        result[i] = {
          kind: 'library',
          shotId: adapted.shotId,
          slots: adapted.slots,
          narration: current.narration,
          fallbackText: current.fallbackText,
        };
      } else if (language && i + 1 < result.length - 1) {
        // Safe deterministic neighbor swap if no alt found
        const next = result[i + 1];
        if (next.kind === 'library' && next.shotId !== current.shotId) {
          result[i] = next;
          result[i + 1] = current;
        }
      }
    }
  }

  return result;
}

function assignDurations(
  shots: DirectorPlannedShot[],
  targetSeconds: number,
  language: string
): number[] {
  const charsPerSec = language === 'bn' ? 13 : 16;

  const raw = shots.map((shot, idx) => {
    const textLen = estimateShotTextLength(shot);
    const readingDur = 1.6 + textLen / charsPerSec;
    const minDur =
      shot.kind === 'library'
        ? getShot(shot.shotId)?.minDuration(shot.slots) ?? 2.4
        : Math.max(2.6, shot.scene.duration || 3.2);

    if (idx === 0) {
      return Number(Math.max(2.5, Math.min(3.5, Math.max(minDur, 2.9))).toFixed(2));
    }

    const rhythmOffset = ((idx % 3) - 1) * 0.25;
    let base = Math.max(minDur, readingDur + rhythmOffset);
    base = Math.min(7.5, Math.max(2.4, base));

    if (idx === shots.length - 1 && shots.length > 1) {
      base = Math.min(8.2, base + 1.2);
    }

    return Number(base.toFixed(2));
  });

  const rawSum = raw.reduce((a, b) => a + b, 0) || 1;
  const minAllowedTotal = Math.max(8, targetSeconds * 0.78);
  const maxAllowedTotal = Math.min(185, targetSeconds * 1.22);

  let desiredTotal = rawSum;
  if (rawSum < minAllowedTotal) {
    desiredTotal = Math.max(targetSeconds, minAllowedTotal);
  } else if (rawSum > maxAllowedTotal) {
    desiredTotal = Math.min(targetSeconds, maxAllowedTotal);
  }

  if (Math.abs(desiredTotal - rawSum) < 0.25) {
    return raw;
  }

  const scale = desiredTotal / rawSum;
  return raw.map((d, idx) => {
    const floorMin = idx === 0 ? 2.4 : 2.1;
    return Number(Math.min(8.5, Math.max(floorMin, d * scale)).toFixed(2));
  });
}

function chooseTransition(
  currentKit: string,
  nextKit: string | null,
  idx: number
): SceneTransition {
  if (!nextKit) {
    return { type: 'fade', duration: 0.45 };
  }
  if (currentKit === nextKit && currentKit !== 'custom') {
    return {
      type: idx % 2 === 0 ? 'push' : 'slide',
      duration: 0.38,
    };
  }
  return {
    type: idx % 2 === 0 ? 'fade' : 'zoom',
    duration: 0.48,
  };
}

export function assembleWithEditor(input: EditorAssembleInput): EditorAssembleResult {
  const look = getLook(input.look);
  const usesCharacter = input.plannedShots.some(
    (s) => s.kind === 'library' && s.shotId.startsWith('character.')
  );
  const resolvedCast = usesCharacter
    ? validateCastSpecs(input.cast, paletteForKit(look.id, 'character'))
    : undefined;

  const variedShots = applyVarietyRules(
    input.plannedShots,
    input.language,
    resolvedCast
  );
  const durations = assignDurations(
    variedShots,
    input.targetSeconds,
    input.language
  );

  const shotsPerKit: Record<string, number> = {};
  let customShotsCount = 0;

  const builtScenes: SceneItem[] = variedShots.map((shot, idx) => {
    const kit = getShotKit(shot);
    shotsPerKit[kit] = (shotsPerKit[kit] ?? 0) + 1;
    if (kit === 'custom') customShotsCount += 1;

    const nextKit = idx < variedShots.length - 1 ? getShotKit(variedShots[idx + 1]) : null;
    const transitionOut = chooseTransition(kit, nextKit, idx);
    const duration = durations[idx];

    let scene: SceneItem;
    if (shot.kind === 'custom') {
      scene = {
        ...shot.scene,
        id: `scene_${idx + 1}`,
        template: 'custom',
        duration,
        narration: shot.narration,
        transitionOut,
        layers: shot.scene.layers.map((l) => ({
          ...l,
          start: Math.min(l.start ?? 0, Math.max(0, duration - 0.3)),
          end: duration,
        })),
      };
    } else {
      const def = getShot(shot.shotId) ?? getShot('kinetic.statement')!;
      scene = def.build(shot.slots, {
        look: look.id,
        palette: paletteForKit(look.id, def.kit),
        aspect: input.aspect,
        width: input.width,
        height: input.height,
        pace: 'normal',
        language: input.language,
        duration,
        sceneIndex: idx,
        narration: shot.narration,
        uploadedImageId: input.uploadedImageId || undefined,
        cast: resolvedCast,
        set: shot.set,
        transitionOut,
      });
    }

    // Add deterministic subtle camera push if scene has no camera keyframes
    if (!scene.camera || scene.camera.length === 0) {
      scene.camera = [
        { t: 0, zoom: 1, cx: 0.5, cy: 0.5, easing: 'easeInOut' },
        {
          t: Number(Math.max(0.5, duration - 0.1).toFixed(2)),
          zoom: idx % 2 === 0 ? 1.055 : 1.045,
          cx: idx % 2 === 0 ? 0.52 : 0.48,
          cy: 0.49,
          easing: 'easeInOut',
        },
      ];
    }

    return scene;
  });

  // Feature uploaded reference image once as a clean dimmed backdrop if not already used
  if (input.uploadedImageId) {
    const alreadyUsed = builtScenes.some((s) =>
      s.layers.some((l) => l.type === 'image' && l.imageId === input.uploadedImageId)
    );
    if (!alreadyUsed) {
      const targetIdx = builtScenes.findIndex(
        (s, i) => i >= Math.min(1, builtScenes.length - 1) && !s.background.set
      );
      if (targetIdx !== -1) {
        const target = builtScenes[targetIdx];
        const bgCol = look.customPalette.bg[0];
        target.background = {
          type: 'image',
          colors: look.customPalette.bg,
          imageId: input.uploadedImageId,
          vignette: true,
        };
        target.layers.unshift({
          id: `${target.id}_img_scrim`,
          type: 'shape',
          shape: 'rect',
          x: 0.5,
          y: 0.5,
          w: 1,
          h: 1,
          anchor: 'center',
          fill: bgCol,
          opacity: 0.72,
          start: 0,
          end: target.duration,
          animations: [],
        });
      }
    }
  }

  const totalDuration = Number(
    builtScenes.reduce((acc, s) => acc + s.duration, 0).toFixed(2)
  );

  const rawDoc: SceneDocument = {
    meta: {
      title: input.title.trim() || 'Untitled Video',
      aspect: input.aspect,
      width: input.width,
      height: input.height,
      fps: 30,
      totalDuration,
      language: input.language || 'en',
      palette: [
        look.customPalette.bg[0],
        look.customPalette.accent,
        look.customPalette.accent2,
        look.customPalette.text,
      ],
      fontFamily: 'Inter',
      style: 'director',
      look: look.id,
      ...(resolvedCast ? { cast: resolvedCast } : {}),
    },
    scenes: builtScenes,
  };

  const sceneDoc = normalizeAndClampSceneDocument(
    rawDoc,
    input.aspect,
    input.resolution
  );

  return {
    sceneDoc,
    shotsPerKit,
    customShotsCount,
  };
}
