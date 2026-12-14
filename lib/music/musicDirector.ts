import { callGeminiJsonWithRecovery, GlobalDeadline } from '@/services/engine/reliableGemini';
import { selectProceduralStyleSequence } from '@/services/images/proceduralArt';
import { clampSceneMotionByMood, getMoodMotionSpec } from './moodTable';
import {
  buildProjectPalette,
  circularHueStd,
  shiftPaletteForSection,
  type FiveColorPalette,
} from './paletteEngine';
import {
  getAdjustedBeatGrid,
  MUSIC_CAMERA_MOVES,
  MUSIC_EFFECTS,
  MUSIC_LOOK_GRADES,
  MUSIC_MOODS,
  MUSIC_TRANSITIONS,
  MUSIC_TYPOGRAPHY_STYLES,
  PROCEDURAL_ART_STYLES,
  type BeatMultiplier,
  type LyricLineTiming,
  type MusicAnalysis,
  type MusicCameraMove,
  type MusicEffectType,
  type MusicLookGrade,
  type MusicLyricLanguage,
  type MusicMood,
  type MusicRatio,
  type MusicSectionLabel,
  type MusicTransitionType,
  type MusicTypographyStyle,
  type MusicVideoPlan,
  type MusicVideoPlanScene,
  type UploadedPictureData,
} from './types';

export const MUSIC_IMAGE_BUDGET = 24;
export const MIN_SCENE_DURATION_SEC = 1.5;
export const MAX_SCENE_DURATION_SEC = 14.0;

export interface MusicDirectorContext {
  durationSec: number;
  analysis: MusicAnalysis;
  beatMultiplier: BeatMultiplier;
  lyricTiming: LyricLineTiming[];
  lyricLines: string[];
  language: MusicLyricLanguage;
  direction: string;
  ratio: MusicRatio;
  uploadedPictures: UploadedPictureData[];
  projectId?: string;
  paletteSeedSalt?: string;
  lookSeedSalt?: string;
}

export interface MusicDirectorSummaryPayload {
  duration: number;
  bpm: number;
  beatMultiplier: BeatMultiplier;
  beatsCount: number;
  sections: Array<{
    label: MusicSectionLabel;
    start: number;
    end: number;
    energy: number;
  }>;
  energyCurve2s: number[];
  lyrics: Array<{
    index: number;
    text: string;
    start: number;
    end: number;
  }>;
  language: MusicLyricLanguage;
  direction: string;
  ratio: MusicRatio;
  uploadedPictures: Array<{ id: string; name: string; order: number }>;
  imageBudget: number;
}

export const MUSIC_DIRECTOR_SYSTEM_PROMPT = `You are a music video film director returning ONLY a valid JSON object matching MusicVideoPlan v1.
You NEVER write drawing code or JavaScript. Your JSON plan drives an app-owned real-time 3D character + animated atmospheric stage renderer.

Directing rules:
1. Follow the user's creative direction when given. If direction is empty, infer a cohesive visual story and world mood from the lyrics, song energy arc, language, and tempo.
2. NEVER invent, translate, or rewrite lyrics. Only reference lyricLineIndexes that match the provided lyrics list.
3. Establish a consistent recurring 3D protagonist in "characterNotes" (age/build such as young traveler or child, jacket/outfit color, pants color, shoe style) so the same stylized 3D character carries through every scene. Keep "imagePrompt" as a concise atmospheric backdrop cue (setting, weather, horizon, light mood) that seeds the procedural stage.
4. Respect song structure and tempo:
   - intro: atmospheric set-up, slower camera move
   - verse: calmer, wider, breathing room
   - chorus: higher energy, faster cuts, richer lighting/effects (you may reuse strong chorus stage cues with different camera moves/crops to keep unique backdrop cues <= 24)
   - bridge: deliberate visual contrast in palette/angle/setting
   - outro: slow resolve and linger
5. If uploadedPictures are provided, use them FIRST in order matched naturally to scenes with imageSource: "upload:<id>". For scenes without an uploaded picture, set imageSource: "ai" (rendered as a 3D character over an animated procedural stage) and write a concise atmospheric imagePrompt.
6. Every scene must stay between 1.5s and 14.0s, cover 0..duration seamlessly with no gaps or overlaps, and align cuts cleanly near beats or section changes.
7. Choose calm camera/transitions for calm/romantic/sad/nostalgic/dreamy moods (never shake or glitch on calm songs), and dynamic movement on energetic/intense/joyful/epic parts.
8. Only output JSON.`;

export function buildMusicDirectorSummary(ctx: MusicDirectorContext): MusicDirectorSummaryPayload {
  const effectiveDuration = Math.max(1.5, Number(ctx.durationSec.toFixed(2)));
  const beatGrid = getAdjustedBeatGrid(ctx.analysis, ctx.beatMultiplier);

  // Sample energyCurve every 2 seconds across effectiveDuration
  const rawCurve = ctx.analysis.energyCurve;
  const energyCurve2s: number[] = [];
  if (rawCurve.length > 0 && ctx.analysis.duration > 0) {
    for (let t = 0; t < effectiveDuration; t += 2) {
      const idx = Math.min(
        rawCurve.length - 1,
        Math.max(0, Math.round((t / ctx.analysis.duration) * (rawCurve.length - 1)))
      );
      energyCurve2s.push(Number((rawCurve[idx] ?? 0.4).toFixed(2)));
    }
  }

  const sections = ctx.analysis.sections
    .filter((s) => s.start < effectiveDuration - 0.1)
    .map((s) => ({
      label: s.label,
      start: Number(s.start.toFixed(2)),
      end: Number(Math.min(effectiveDuration, s.end).toFixed(2)),
      energy: Number(s.energy.toFixed(2)),
    }));

  const lyrics =
    ctx.lyricTiming.length > 0
      ? ctx.lyricTiming
          .filter((l) => l.start < effectiveDuration)
          .map((l, idx) => ({
            index: typeof l.index === 'number' ? l.index : idx,
            text: l.text,
            start: Number(l.start.toFixed(2)),
            end: Number(Math.min(effectiveDuration, Math.max(l.start + 0.3, l.end)).toFixed(2)),
          }))
      : ctx.lyricLines.map((text, idx) => ({
          index: idx,
          text,
          start: Number(((idx / Math.max(1, ctx.lyricLines.length)) * effectiveDuration).toFixed(2)),
          end: Number((((idx + 1) / Math.max(1, ctx.lyricLines.length)) * effectiveDuration).toFixed(2)),
        }));

  const sortedPics = [...ctx.uploadedPictures]
    .sort((a, b) => a.order - b.order)
    .map((p) => ({ id: p.id, name: p.name, order: p.order }));

  return {
    duration: effectiveDuration,
    bpm: beatGrid.bpm,
    beatMultiplier: beatGrid.multiplier,
    beatsCount: beatGrid.beats.filter((b) => b <= effectiveDuration).length,
    sections,
    energyCurve2s,
    lyrics,
    language: ctx.language,
    direction: ctx.direction.trim(),
    ratio: ctx.ratio,
    uploadedPictures: sortedPics,
    imageBudget: MUSIC_IMAGE_BUDGET,
  };
}

export function buildMusicDirectorPrompt(summary: MusicDirectorSummaryPayload): string {
  return `Create a complete MusicVideoPlan v1 JSON for this track.

Input Analysis & Context:
${JSON.stringify(summary, null, 2)}

Required JSON schema:
{
  "schemaVersion": 1,
  "concept": "one-sentence visual concept",
  "moodArc": "brief emotional arc across the song",
  "palette": ["#hex1", "#hex2", "#hex3", "#hex4", "#hex5"],
  "look": {
    "grain": 0.0-1.0,
    "vignette": 0.0-1.0,
    "grade": "warm|cool|neutral|bleach|vivid",
    "letterbox": boolean
  },
  "typography": {
    "style": "karaoke-sweep|word-pop|line-fade|big-impact|neon-glow|handwritten-reveal|stacked-kinetic",
    "accent": "#hex"
  },
  "characterNotes": "recurring 3D protagonist description with outfit color, pants, shoes, and build (e.g. young traveler in crimson jacket, dark denim jeans, white sneakers)",
  "scenes": [
    {
      "id": "scene_1",
      "start": 0,
      "end": 5.2,
      "sectionLabel": "intro|verse|chorus|bridge|outro",
      "lyricLineIndexes": [0, 1],
      "mood": "calm|romantic|sad|nostalgic|hopeful|joyful|energetic|intense|dark|epic|dreamy",
      "energy": 0.0-1.0,
      "imagePrompt": "short atmospheric backdrop cue for animated stage (setting, sky, weather, lighting)",
      "imageSource": "upload:<id> or ai",
      "camera": {
        "move": "push-in|pull-out|drift-left|drift-right|tilt-up|tilt-down|orbit-slow|handheld|whip",
        "amount": 0.0-1.0
      },
      "transitionIn": "crossfade|dip-to-black|flash|whip-blur|zoom-through|push|glitch|luma-wipe|iris|light-leak",
      "effects": ["dust|petals|snow|rain|embers|sparkles|stars|lens-flare|light-sweep|chromatic|shake"]
    }
  ]
}

Remember:
- Total unique imagePrompt strings across non-upload scenes must be <= ${summary.imageBudget}. Reuse strong chorus stage cues verbatim across repeated choruses while changing camera.move or effects.
- Use all uploadedPictures FIRST in order via "upload:<id>" before switching to "ai".`;
}

function isValidHexColor(val: unknown): val is string {
  return typeof val === 'string' && /^#[0-9a-f]{6}$/i.test(val.trim());
}

function coerceEnum<T extends string>(val: unknown, allowed: readonly T[], fallback: T): T {
  if (typeof val === 'string') {
    const clean = val.trim().toLowerCase();
    const hit = allowed.find((item) => item === clean);
    if (hit) return hit;
  }
  return fallback;
}

function clampNum(val: unknown, min: number, max: number, fallback: number): number {
  const n = typeof val === 'number' && Number.isFinite(val) ? val : Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function inferDefaultMoodFromContext(ctx: MusicDirectorContext): MusicMood {
  const dir = ctx.direction.toLowerCase();
  if (/sad|lonely|heartbreak|tears|cry|melanchol|rain/.test(dir)) return 'sad';
  if (/romant|love|couple|warm|tender|kiss/.test(dir)) return 'romantic';
  if (/dark|noir|shadow|goth|midnight|haunt/.test(dir)) return 'dark';
  if (/epic|cinematic|grand|hero|orchestr/.test(dir)) return 'epic';
  if (/dream|ethereal|float|surreal|cloud|nebula/.test(dir)) return 'dreamy';
  if (/nostalg|retro|vintage|memory|childhood/.test(dir)) return 'nostalgic';
  if (/joy|happy|party|celebrat|dance|bright/.test(dir)) return 'joyful';
  if (/intense|rage|fire|thunder|rock|metal|rap/.test(dir)) return 'intense';
  if (/hopeful|sunrise|dawn|rise/.test(dir)) return 'hopeful';

  const avgEnergy =
    ctx.analysis.sections.length > 0
      ? ctx.analysis.sections.reduce((acc, s) => acc + s.energy, 0) / ctx.analysis.sections.length
      : 0.45;
  const bpm = getAdjustedBeatGrid(ctx.analysis, ctx.beatMultiplier).bpm;

  if (avgEnergy > 0.72 || bpm >= 126) return 'energetic';
  if (avgEnergy > 0.56) return 'hopeful';
  if (avgEnergy < 0.35 && bpm < 92) return 'calm';
  return 'dreamy';
}

function findNearestSnapBeat(
  t: number,
  beats: number[],
  downbeats: number[],
  minT: number,
  maxT: number
): number {
  let bestT = t;
  let bestDist = Infinity;

  for (const d of downbeats) {
    if (d < minT || d > maxT) continue;
    const dist = Math.abs(d - t);
    if (dist <= 0.15 && dist < bestDist) {
      bestDist = dist;
      bestT = d;
    }
  }
  if (bestDist <= 0.15) return bestT;

  bestDist = Infinity;
  for (const b of beats) {
    if (b < minT || b > maxT) continue;
    const dist = Math.abs(b - t);
    if (dist <= 0.25 && dist < bestDist) {
      bestDist = dist;
      bestT = b;
    }
  }
  return bestT;
}

function splitLongScene(
  scene: MusicVideoPlanScene,
  maxDur: number,
  beats: number[],
  downbeats: number[]
): MusicVideoPlanScene[] {
  const dur = scene.end - scene.start;
  if (dur <= maxDur) return [scene];

  const count = Math.ceil(dur / maxDur);
  const out: MusicVideoPlanScene[] = [];
  const step = dur / count;
  const spec = getMoodMotionSpec(scene.mood, scene.energy);

  let prevStart = scene.start;
  for (let i = 0; i < count; i++) {
    const isLast = i === count - 1;
    const rawEnd = isLast ? scene.end : scene.start + step * (i + 1);
    const snappedEnd = isLast
      ? scene.end
      : findNearestSnapBeat(
          rawEnd,
          beats,
          downbeats,
          prevStart + MIN_SCENE_DURATION_SEC,
          scene.end - MIN_SCENE_DURATION_SEC
        );
    const end = Math.max(prevStart + MIN_SCENE_DURATION_SEC, snappedEnd);
    const moveIdx = i % spec.preferredCameraMoves.length;
    out.push({
      ...scene,
      id: i === 0 ? scene.id : `${scene.id}_p${i + 1}`,
      start: Number(prevStart.toFixed(3)),
      end: Number(end.toFixed(3)),
      camera: {
        ...scene.camera,
        move: i === 0 ? scene.camera.move : spec.preferredCameraMoves[moveIdx],
      },
      lyricLineIndexes: [],
    });
    prevStart = end;
  }
  return out;
}

function getSectionAtTime(
  t: number,
  analysis: MusicAnalysis
): { label: MusicSectionLabel; energy: number } {
  for (const s of analysis.sections) {
    if (t >= s.start && t <= s.end) {
      return { label: s.label, energy: s.energy };
    }
  }
  return { label: 'verse', energy: 0.45 };
}

/**
 * Normalizes and strictly enforces all MusicVideoPlan v1 invariants:
 * - continuous 0..effectiveDuration with zero gaps or overlaps
 * - each scene duration in [1.5s, 14.0s] (short durations merged cleanly)
 * - boundaries snapped to adjusted beat grid (downbeat <= 0.15s, beat <= 0.25s)
 * - all timed lyric lines assigned to at least one overlapping scene
 * - adjacent scenes never have both identical camera.move AND transitionIn
 * - transitionIn never repeats > 2 consecutive scenes
 * - uploaded pictures applied FIRST in order before AI prompts
 * - non-upload unique AI image prompts capped at <= 24
 */
export function normalizeAndGuardMusicVideoPlan(
  rawPlan: unknown,
  ctx: MusicDirectorContext
): MusicVideoPlan {
  const duration = Math.max(MIN_SCENE_DURATION_SEC, Number(ctx.durationSec.toFixed(3)));
  const beatGrid = getAdjustedBeatGrid(ctx.analysis, ctx.beatMultiplier);
  const defaultMood = inferDefaultMoodFromContext(ctx);
  const defaultSpec = getMoodMotionSpec(defaultMood, 0.5);

  const rawObj =
    rawPlan && typeof rawPlan === 'object' ? (rawPlan as Record<string, unknown>) : {};

  const rawLook =
    rawObj.look && typeof rawObj.look === 'object'
      ? (rawObj.look as Record<string, unknown>)
      : {};
  const rawTypo =
    rawObj.typography && typeof rawObj.typography === 'object'
      ? (rawObj.typography as Record<string, unknown>)
      : {};

  const rawPalette = Array.isArray(rawObj.palette) ? rawObj.palette : [];
  const avgEnergy =
    ctx.analysis.sections.length > 0
      ? ctx.analysis.sections.reduce((acc, s) => acc + s.energy, 0) / ctx.analysis.sections.length
      : 0.5;
  const projectSeed =
    ctx.projectId ||
    `${ctx.analysis.duration.toFixed(1)}:${ctx.language}:${ctx.direction.trim().slice(0, 40)}:${ctx.ratio}`;
  const paletteSeed =
    typeof rawObj.paletteSeed === 'string' && rawObj.paletteSeed.trim()
      ? rawObj.paletteSeed.trim()
      : `${projectSeed}:${ctx.paletteSeedSalt || 'v1'}`;
  const lookSeed =
    typeof rawObj.lookSeed === 'string' && rawObj.lookSeed.trim()
      ? rawObj.lookSeed.trim()
      : `${projectSeed}:${ctx.lookSeedSalt || 'v1'}`;

  const generatedPalette = buildProjectPalette({
    seed: paletteSeed,
    direction: ctx.direction,
    mood: defaultMood,
    avgEnergy,
    bpm: beatGrid.bpm,
  });

  const hasValidAiPalette =
    rawPalette.length >= 5 && rawPalette.slice(0, 5).every((c) => isValidHexColor(c));
  const aiPalette: FiveColorPalette | null = hasValidAiPalette
    ? [
        rawPalette[0].trim(),
        rawPalette[1].trim(),
        rawPalette[2].trim(),
        rawPalette[3].trim(),
        rawPalette[4].trim(),
      ]
    : null;

  const palette: FiveColorPalette =
    aiPalette && circularHueStd(aiPalette) >= 0.08 ? aiPalette : generatedPalette;

  const lookGrade = coerceEnum<MusicLookGrade>(rawLook.grade, MUSIC_LOOK_GRADES, defaultSpec.grade);
  const look = {
    grain: Number(clampNum(rawLook.grain, 0, 1, 0.18).toFixed(2)),
    vignette: Number(
      clampNum(
        rawLook.vignette,
        0,
        1,
        (defaultSpec.vignetteRange[0] + defaultSpec.vignetteRange[1]) * 0.5
      ).toFixed(2)
    ),
    grade: lookGrade,
    letterbox: typeof rawLook.letterbox === 'boolean' ? rawLook.letterbox : ctx.ratio === '16:9',
  };

  const typography = {
    style: coerceEnum<MusicTypographyStyle>(
      rawTypo.style,
      MUSIC_TYPOGRAPHY_STYLES,
      defaultSpec.preferredTypography
    ),
    accent: isValidHexColor(rawTypo.accent) ? rawTypo.accent.trim() : palette[4],
  };

  const concept =
    typeof rawObj.concept === 'string' && rawObj.concept.trim()
      ? rawObj.concept.trim().slice(0, 260)
      : ctx.direction.trim() || `${defaultMood} atmospheric visual journey set to rhythm`;
  const moodArc =
    typeof rawObj.moodArc === 'string' && rawObj.moodArc.trim()
      ? rawObj.moodArc.trim().slice(0, 220)
      : `Builds steadily through verses into vibrant chorus peaks and settles gently on the outro.`;
  const characterNotes =
    typeof rawObj.characterNotes === 'string' && rawObj.characterNotes.trim()
      ? rawObj.characterNotes.trim().slice(0, 320)
      : ctx.direction.trim() ||
        `Consistent atmospheric protagonist and cohesive ${defaultMood} lighting across every scene.`;

  // Coerce raw scenes
  const rawScenes = Array.isArray(rawObj.scenes) ? rawObj.scenes : [];
  const validUploadIds = new Set(ctx.uploadedPictures.map((p) => p.id));

  let scenes: MusicVideoPlanScene[] = rawScenes
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item, idx) => {
      const roughStart = clampNum(item.start, 0, duration, 0);
      const sec = getSectionAtTime(roughStart, ctx.analysis);
      const sectionLabel = coerceEnum<MusicSectionLabel>(
        item.sectionLabel,
        ['intro', 'verse', 'chorus', 'bridge', 'outro'] as const,
        sec.label
      );
      const energy = Number(clampNum(item.energy, 0, 1, sec.energy).toFixed(2));
      const mood = coerceEnum<MusicMood>(item.mood, MUSIC_MOODS, defaultMood);
      const spec = getMoodMotionSpec(mood, energy);

      const rawCam =
        item.camera && typeof item.camera === 'object'
          ? (item.camera as Record<string, unknown>)
          : {};
      const camMove = coerceEnum<MusicCameraMove>(
        rawCam.move,
        MUSIC_CAMERA_MOVES,
        spec.preferredCameraMoves[idx % spec.preferredCameraMoves.length]
      );
      const camAmount = clampNum(
        rawCam.amount,
        spec.cameraAmountRange[0],
        spec.cameraAmountRange[1],
        (spec.cameraAmountRange[0] + spec.cameraAmountRange[1]) * 0.5
      );

      const transitionIn = coerceEnum<MusicTransitionType>(
        item.transitionIn,
        MUSIC_TRANSITIONS,
        idx === 0 ? 'crossfade' : spec.preferredTransitions[idx % spec.preferredTransitions.length]
      );

      const rawEffects = Array.isArray(item.effects) ? item.effects : spec.defaultEffects;
      const effects = rawEffects
        .map((fx) => coerceEnum<MusicEffectType>(fx, MUSIC_EFFECTS, spec.defaultEffects[0]))
        .filter((fx, fIdx, arr) => arr.indexOf(fx) === fIdx);

      const rawSource = typeof item.imageSource === 'string' ? item.imageSource.trim() : 'ai';
      let imageSource = 'ai';
      if (rawSource.startsWith('upload:')) {
        const upId = rawSource.slice('upload:'.length);
        if (validUploadIds.has(upId)) {
          imageSource = rawSource;
        }
      }

      const rawPrompt =
        typeof item.imagePrompt === 'string' && item.imagePrompt.trim()
          ? item.imagePrompt.trim()
          : `${characterNotes}, ${mood} ${sectionLabel} atmosphere, cinematic framing`;

      const rawStyle =
        typeof item.proceduralStyle === 'string' &&
        (PROCEDURAL_ART_STYLES as readonly string[]).includes(item.proceduralStyle)
          ? (item.proceduralStyle as MusicVideoPlanScene['proceduralStyle'])
          : undefined;
      const rawScenePalette = Array.isArray(item.palette) &&
        item.palette.length >= 5 &&
        item.palette.slice(0, 5).every((c) => isValidHexColor(c))
        ? ([
            item.palette[0].trim(),
            item.palette[1].trim(),
            item.palette[2].trim(),
            item.palette[3].trim(),
            item.palette[4].trim(),
          ] as FiveColorPalette)
        : undefined;
      const rawSceneSeed =
        typeof item.sceneSeed === 'string' && item.sceneSeed.trim()
          ? item.sceneSeed.trim()
          : undefined;

      return clampSceneMotionByMood({
        id:
          typeof item.id === 'string' && item.id.trim()
            ? item.id.trim()
            : `scene_${idx + 1}`,
        start: roughStart,
        end: clampNum(item.end, roughStart + 0.5, duration, duration),
        sectionLabel,
        lyricLineIndexes: [],
        mood,
        energy,
        imagePrompt: rawPrompt,
        imageSource,
        ...(rawStyle ? { proceduralStyle: rawStyle } : {}),
        ...(rawScenePalette ? { palette: rawScenePalette } : {}),
        ...(rawSceneSeed ? { sceneSeed: rawSceneSeed } : {}),
        camera: {
          move: camMove,
          amount: Number(camAmount.toFixed(2)),
        },
        transitionIn,
        effects,
      });
    });

  if (scenes.length === 0) {
    return buildFallbackMusicVideoPlan(ctx);
  }

  scenes.sort((a, b) => a.start - b.start);

  // Merge scenes shorter than MIN_SCENE_DURATION_SEC and enforce continuous 0..duration coverage
  const merged: MusicVideoPlanScene[] = [];
  for (let i = 0; i < scenes.length; i++) {
    const cur = { ...scenes[i] };
    if (merged.length === 0) {
      cur.start = 0;
      merged.push(cur);
      continue;
    }
    const prev = merged[merged.length - 1];
    cur.start = prev.end;
    if (cur.end - cur.start < MIN_SCENE_DURATION_SEC) {
      if (cur.end > prev.end) {
        prev.end = cur.end;
      }
      continue;
    }
    merged.push(cur);
  }

  if (merged[0].end - merged[0].start < MIN_SCENE_DURATION_SEC) {
    merged[0].end = Math.min(duration, MIN_SCENE_DURATION_SEC);
  }
  merged[merged.length - 1].end = duration;

  // Enforce no trailing stub < MIN_SCENE_DURATION_SEC
  while (
    merged.length > 1 &&
    merged[merged.length - 1].end - merged[merged.length - 1].start < MIN_SCENE_DURATION_SEC
  ) {
    merged.pop();
    merged[merged.length - 1].end = duration;
  }

  // Beat-snap internal cut boundaries while maintaining >= MIN_SCENE_DURATION_SEC per scene
  for (let i = 0; i < merged.length - 1; i++) {
    const left = merged[i];
    const right = merged[i + 1];
    const minCut = left.start + MIN_SCENE_DURATION_SEC;
    const maxCut = right.end - MIN_SCENE_DURATION_SEC;
    if (minCut <= maxCut) {
      const snapped = findNearestSnapBeat(
        left.end,
        beatGrid.beats,
        beatGrid.downbeats,
        minCut,
        maxCut
      );
      left.end = Number(snapped.toFixed(3));
      right.start = left.end;
    }
  }

  // Split any scene exceeding MAX_SCENE_DURATION_SEC (14s)
  const bounded: MusicVideoPlanScene[] = [];
  for (const sc of merged) {
    const pieces = splitLongScene(sc, MAX_SCENE_DURATION_SEC, beatGrid.beats, beatGrid.downbeats);
    bounded.push(...pieces);
  }

  // Normalize IDs, enforce zero consecutive duplicate transitions, alternate camera moves,
  // and assign section-shifted palettes + spaced procedural styles + deterministic sceneSeeds.
  const plannedStyles = selectProceduralStyleSequence({
    scenes: bounded.map((s, idx) => ({
      id: `scene_${idx + 1}`,
      start: s.start,
      end: s.end,
      mood: s.mood,
      energy: s.energy,
      sectionLabel: s.sectionLabel,
    })),
    seed: lookSeed,
  });

  const SECTION_BOUNDARY_TRANSITIONS: Record<MusicSectionLabel, MusicTransitionType[]> = {
    intro: ['crossfade', 'blur-dissolve'],
    verse: ['blur-dissolve', 'luma-wipe', 'crossfade'],
    chorus: ['light-leak', 'whip-blur', 'zoom-through', 'flash'],
    bridge: ['iris', 'blur-dissolve', 'dip-to-black'],
    outro: ['dip-to-black', 'blur-dissolve', 'crossfade'],
  };

  let lastTransition: MusicTransitionType | null = null;
  let sectionOccurrence = 0;
  for (let i = 0; i < bounded.length; i++) {
    const cur = bounded[i];
    cur.id = `scene_${i + 1}`;
    cur.start = i === 0 ? 0 : bounded[i - 1].end;
    if (i === bounded.length - 1) {
      cur.end = duration;
    }

    const prev = i > 0 ? bounded[i - 1] : null;
    const isSectionBoundary = Boolean(prev && prev.sectionLabel !== cur.sectionLabel);
    if (isSectionBoundary) {
      sectionOccurrence += 1;
    }

    const spec = getMoodMotionSpec(cur.mood, cur.energy);
    if (isSectionBoundary && cur.transitionIn === lastTransition) {
      const sigPool = SECTION_BOUNDARY_TRANSITIONS[cur.sectionLabel] ?? spec.preferredTransitions;
      cur.transitionIn =
        sigPool.find((t) => t !== lastTransition) ||
        spec.preferredTransitions.find((t) => t !== lastTransition) ||
        MUSIC_TRANSITIONS.find((t) => t !== lastTransition) ||
        'blur-dissolve';
    } else if (i > 0 && cur.transitionIn === lastTransition) {
      const altTrans =
        spec.preferredTransitions.find((t) => t !== lastTransition) ||
        MUSIC_TRANSITIONS.find((t) => t !== lastTransition) ||
        'crossfade';
      cur.transitionIn = altTrans;
    }

    if (prev && cur.camera.move === prev.camera.move) {
      const altMove =
        spec.preferredCameraMoves.find((m) => m !== prev.camera.move) ||
        MUSIC_CAMERA_MOVES.find((m) => m !== prev.camera.move) ||
        'push-in';
      cur.camera = {
        ...cur.camera,
        move: altMove,
      };
    }

    // Ensure lively visible motion while respecting mood bounds
    const minCamAmt = Math.min(spec.cameraAmountRange[1], Math.max(spec.cameraAmountRange[0], 0.38));
    cur.camera = {
      ...cur.camera,
      amount: Number(Math.max(minCamAmt, cur.camera.amount).toFixed(2)),
    };

    if (!cur.proceduralStyle) {
      cur.proceduralStyle = plannedStyles[i] ?? PROCEDURAL_ART_STYLES[i % PROCEDURAL_ART_STYLES.length];
    }
    if (!cur.sceneSeed) {
      cur.sceneSeed = `${lookSeed}:${cur.id}:${cur.proceduralStyle}`;
    }
    if (!cur.palette) {
      cur.palette = shiftPaletteForSection(
        palette,
        cur.sectionLabel,
        sectionOccurrence,
        cur.energy,
        paletteSeed
      );
    }

    lastTransition = cur.transitionIn;
  }

  // Enforce uploaded pictures FIRST in order if uploaded pictures exist
  if (ctx.uploadedPictures.length > 0) {
    const sortedUploads = [...ctx.uploadedPictures].sort((a, b) => a.order - b.order);
    const alreadyUsed = new Set(
      bounded
        .filter((s) => s.imageSource.startsWith('upload:'))
        .map((s) => s.imageSource.slice('upload:'.length))
    );
    const missingUploads = sortedUploads.filter((p) => !alreadyUsed.has(p.id));
    if (missingUploads.length > 0 && alreadyUsed.size === 0) {
      for (let i = 0; i < Math.min(bounded.length, sortedUploads.length); i++) {
        bounded[i].imageSource = `upload:${sortedUploads[i].id}`;
      }
    }
  }

  // Enforce image budget: <= 24 unique non-upload image prompts
  const uniquePrompts: string[] = [];
  const canonicalBySection = new Map<MusicSectionLabel, string>();
  for (const sc of bounded) {
    if (sc.imageSource.startsWith('upload:')) continue;
    const normPrompt = sc.imagePrompt.trim();
    if (uniquePrompts.includes(normPrompt)) {
      if (!canonicalBySection.has(sc.sectionLabel)) {
        canonicalBySection.set(sc.sectionLabel, normPrompt);
      }
      continue;
    }
    if (uniquePrompts.length < MUSIC_IMAGE_BUDGET) {
      uniquePrompts.push(normPrompt);
      if (!canonicalBySection.has(sc.sectionLabel)) {
        canonicalBySection.set(sc.sectionLabel, normPrompt);
      }
    } else {
      const reused =
        canonicalBySection.get(sc.sectionLabel) ||
        uniquePrompts[uniquePrompts.length - 1] ||
        normPrompt;
      sc.imagePrompt = reused;
    }
  }

  // Map every timed lyric line to at least one overlapping scene (prefer best overlap)
  for (const sc of bounded) {
    sc.lyricLineIndexes = [];
  }
  const effectiveLyrics =
    ctx.lyricTiming.length > 0
      ? ctx.lyricTiming
      : ctx.lyricLines.map((text, index) => ({
          index,
          text,
          start: (index / Math.max(1, ctx.lyricLines.length)) * duration,
          end: ((index + 1) / Math.max(1, ctx.lyricLines.length)) * duration,
          confidence: 'medium' as const,
        }));

  for (let lIdx = 0; lIdx < effectiveLyrics.length; lIdx++) {
    const line = effectiveLyrics[lIdx];
    const lineIdx = typeof line.index === 'number' ? line.index : lIdx;
    if (line.start >= duration) continue;

    let assignedAny = false;
    let bestSceneIdx = 0;
    let bestOverlap = -1;

    for (let sIdx = 0; sIdx < bounded.length; sIdx++) {
      const sc = bounded[sIdx];
      const overlap = Math.min(sc.end, line.end) - Math.max(sc.start, line.start);
      if (overlap > 0.02) {
        sc.lyricLineIndexes.push(lineIdx);
        assignedAny = true;
      }
      const distScore = overlap > bestOverlap ? overlap : bestOverlap;
      if (overlap > bestOverlap) {
        bestOverlap = distScore;
        bestSceneIdx = sIdx;
      }
    }

    if (!assignedAny && bounded[bestSceneIdx]) {
      bounded[bestSceneIdx].lyricLineIndexes.push(lineIdx);
    }
  }

  return {
    schemaVersion: 1,
    concept,
    moodArc,
    palette,
    paletteSeed,
    lookSeed,
    look,
    typography,
    characterNotes,
    scenes: bounded,
  };
}

/**
 * Deterministic beat-synced fallback MusicVideoPlan v1.
 * Used cleanly if Gemini API key is missing, rate-limited, offline, or returns invalid JSON.
 */
export function buildFallbackMusicVideoPlan(ctx: MusicDirectorContext): MusicVideoPlan {
  const duration = Math.max(MIN_SCENE_DURATION_SEC, Number(ctx.durationSec.toFixed(3)));
  const beatGrid = getAdjustedBeatGrid(ctx.analysis, ctx.beatMultiplier);
  const baseMood = inferDefaultMoodFromContext(ctx);
  const baseSpec = getMoodMotionSpec(baseMood, 0.5);

  const sections =
    ctx.analysis.sections.length > 0
      ? ctx.analysis.sections
      : [
          { index: 0, label: 'intro' as const, start: 0, end: Math.min(duration, duration * 0.15), energy: 0.35, confidence: 0.6 },
          { index: 1, label: 'verse' as const, start: Math.min(duration, duration * 0.15), end: Math.min(duration, duration * 0.45), energy: 0.48, confidence: 0.6 },
          { index: 2, label: 'chorus' as const, start: Math.min(duration, duration * 0.45), end: Math.min(duration, duration * 0.75), energy: 0.78, confidence: 0.6 },
          { index: 3, label: 'outro' as const, start: Math.min(duration, duration * 0.75), end: duration, energy: 0.32, confidence: 0.6 },
        ];

  const sortedPics = [...ctx.uploadedPictures].sort((a, b) => a.order - b.order);
  let picCursor = 0;

  const rawScenes: MusicVideoPlanScene[] = [];
  let cursor = 0;
  let sceneIdx = 0;

  const sectionPromptFlavors: Record<MusicSectionLabel, string> = {
    intro: 'wide atmospheric establishing shot, soft depth, calm anticipation',
    verse: 'intimate medium shot, moody storytelling framing, soft rim light',
    chorus: 'dramatic dynamic angle, luminous highlights, expressive atmosphere',
    bridge: 'unexpected contrasting perspective, moody color shift, reflective glow',
    outro: 'serene wide resolve, fading warm horizon light, tranquil silhouette',
  };

  const projectSeed =
    ctx.projectId ||
    `${ctx.analysis.duration.toFixed(1)}:${ctx.language}:${ctx.direction.trim().slice(0, 40)}:${ctx.ratio}`;
  const paletteSeed = `${projectSeed}:${ctx.paletteSeedSalt || 'v1'}`;
  const avgEnergy =
    sections.reduce((acc, s) => acc + s.energy, 0) / Math.max(1, sections.length);
  const generatedPalette = buildProjectPalette({
    seed: paletteSeed,
    direction: ctx.direction,
    mood: baseMood,
    avgEnergy,
    bpm: beatGrid.bpm,
  });

  while (cursor < duration - 0.1) {
    const sec =
      sections.find((s) => cursor >= s.start - 0.05 && cursor < s.end) ??
      sections[sections.length - 1];
    const mood: MusicMood =
      sec.label === 'chorus'
        ? baseMood === 'calm' || baseMood === 'sad'
          ? 'hopeful'
          : sec.energy > 0.72
            ? 'energetic'
            : baseMood
        : sec.label === 'bridge'
          ? 'dreamy'
          : baseMood;
    const spec = getMoodMotionSpec(mood, sec.energy);

    // Calibrate scene length by section energy so 3-4 min songs stay vibrant (>=12 cuts/min on med/high)
    let desiredHold: number;
    if (sec.label === 'chorus' || sec.energy >= 0.65) {
      desiredHold = Math.min(3.1, Math.max(1.8, spec.holdRange[0] + (1 - sec.energy) * 1.1));
    } else if (sec.energy >= 0.4 || sec.label === 'verse') {
      desiredHold = Math.min(4.6, Math.max(2.7, (spec.holdRange[0] + spec.holdRange[1]) * 0.46));
    } else {
      desiredHold = Math.min(7.2, Math.max(4.4, (spec.holdRange[0] + spec.holdRange[1]) * 0.56));
    }

    let targetEnd = cursor + desiredHold;
    if (duration - targetEnd < MIN_SCENE_DURATION_SEC * 1.1) {
      targetEnd = duration;
    } else {
      targetEnd = findNearestSnapBeat(
        targetEnd,
        beatGrid.beats,
        beatGrid.downbeats,
        cursor + MIN_SCENE_DURATION_SEC,
        duration - MIN_SCENE_DURATION_SEC
      );
    }

    const uploaded = picCursor < sortedPics.length ? sortedPics[picCursor++] : null;
    const imageSource = uploaded ? `upload:${uploaded.id}` : 'ai';

    const dirSeed = ctx.direction.trim() || `${baseMood} atmospheric cinema`;
    const chorusReusableTag =
      sec.label === 'chorus' ? `chorus-keyframe-${sceneIdx % 3}` : `${sec.label}-keyframe-${sceneIdx % 6}`;

    rawScenes.push(
      clampSceneMotionByMood({
        id: `scene_${sceneIdx + 1}`,
        start: Number(cursor.toFixed(3)),
        end: Number(Math.min(duration, targetEnd).toFixed(3)),
        sectionLabel: sec.label,
        lyricLineIndexes: [],
        mood,
        energy: Number(sec.energy.toFixed(2)),
        imagePrompt: `${dirSeed}, ${sectionPromptFlavors[sec.label]}, ${chorusReusableTag}, ratio ${ctx.ratio}`,
        imageSource,
        camera: {
          move: spec.preferredCameraMoves[sceneIdx % spec.preferredCameraMoves.length],
          amount: Number(
            Math.max(
              0.42,
              Math.min(spec.cameraAmountRange[1], (spec.cameraAmountRange[0] + spec.cameraAmountRange[1]) * 0.65)
            ).toFixed(2)
          ),
        },
        transitionIn:
          sceneIdx === 0
            ? 'crossfade'
            : spec.preferredTransitions[sceneIdx % spec.preferredTransitions.length],
        effects: spec.defaultEffects.slice(0, 2),
      })
    );

    cursor = targetEnd;
    sceneIdx += 1;
    if (sceneIdx > 220) break;
  }

  return normalizeAndGuardMusicVideoPlan(
    {
      schemaVersion: 1,
      concept: ctx.direction.trim() || `${baseMood} beat-synced visual sequence`,
      moodArc: `Follows song dynamics from ${sections[0]?.label || 'intro'} through chorus peaks to outro.`,
      palette: generatedPalette,
      paletteSeed,
      look: {
        grain: 0.18,
        vignette: Number(((baseSpec.vignetteRange[0] + baseSpec.vignetteRange[1]) * 0.5).toFixed(2)),
        grade: baseSpec.grade,
        letterbox: ctx.ratio === '16:9',
      },
      typography: {
        style: baseSpec.preferredTypography,
        accent: generatedPalette[4],
      },
      characterNotes: ctx.direction.trim() || `Atmospheric ${baseMood} cinematography.`,
      scenes: rawScenes,
    },
    ctx
  );
}

const DIRECTOR_RESPONSE_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    schemaVersion: { type: 'integer' },
    concept: { type: 'string' },
    moodArc: { type: 'string' },
    palette: { type: 'array', items: { type: 'string' } },
    look: {
      type: 'object',
      properties: {
        grain: { type: 'number' },
        vignette: { type: 'number' },
        grade: { type: 'string' },
        letterbox: { type: 'boolean' },
      },
      required: ['grain', 'vignette', 'grade', 'letterbox'],
    },
    typography: {
      type: 'object',
      properties: {
        style: { type: 'string' },
        accent: { type: 'string' },
      },
      required: ['style', 'accent'],
    },
    characterNotes: { type: 'string' },
    scenes: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          start: { type: 'number' },
          end: { type: 'number' },
          sectionLabel: { type: 'string' },
          lyricLineIndexes: { type: 'array', items: { type: 'integer' } },
          mood: { type: 'string' },
          energy: { type: 'number' },
          imagePrompt: { type: 'string' },
          imageSource: { type: 'string' },
          camera: {
            type: 'object',
            properties: {
              move: { type: 'string' },
              amount: { type: 'number' },
            },
            required: ['move', 'amount'],
          },
          transitionIn: { type: 'string' },
          effects: { type: 'array', items: { type: 'string' } },
        },
        required: [
          'id',
          'start',
          'end',
          'sectionLabel',
          'mood',
          'energy',
          'imagePrompt',
          'imageSource',
          'camera',
          'transitionIn',
          'effects',
        ],
      },
    },
  },
  required: ['concept', 'moodArc', 'palette', 'look', 'typography', 'characterNotes', 'scenes'],
};

export interface DirectMusicVideoResult {
  plan: MusicVideoPlan;
  usedFallback: boolean;
  modelUsed?: string;
  notice?: string;
}

export async function directMusicVideo(
  ctx: MusicDirectorContext,
  opts?: {
    model?: string;
    signal?: AbortSignal;
    timeoutMs?: number;
  }
): Promise<DirectMusicVideoResult> {
  const summary = buildMusicDirectorSummary(ctx);
  const prompt = buildMusicDirectorPrompt(summary);
  const deadline = new GlobalDeadline(opts?.timeoutMs ?? 75_000);

  try {
    const res = await callGeminiJsonWithRecovery<MusicVideoPlan>({
      label: 'music-director',
      prompt,
      systemInstruction: MUSIC_DIRECTOR_SYSTEM_PROMPT,
      model: opts?.model,
      maxOutputTokens: 8192,
      temperature: 0.45,
      responseSchema: DIRECTOR_RESPONSE_SCHEMA,
      signal: opts?.signal,
      suppressToast: true,
      deadline,
      validate: (parsed) => normalizeAndGuardMusicVideoPlan(parsed, ctx),
    });

    return {
      plan: res.data,
      usedFallback: false,
      modelUsed: res.modelUsed,
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    const reason = err instanceof Error ? err.message : 'Director call failed';
    return {
      plan: buildFallbackMusicVideoPlan(ctx),
      usedFallback: true,
      notice: `Used automatic beat-synced fallback director (${reason}).`,
    };
  }
}
