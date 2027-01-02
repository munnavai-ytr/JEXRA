import {
  Beat,
  DurationPref,
  estimateSpeechSeconds,
  PLAN_LIMITS,
  PlanPacing,
  PlanVoice,
  roundOneDecimal,
  VideoPlan,
  VideoPlanSchema,
} from './types';

export interface NormalizeContext {
  idea?: string;
  durationPref?: DurationPref;
  language?: string;
  targetDurationSec?: number;
  voiceMode?: PlanVoice;
}

export interface NormalizePlanResult {
  plan: VideoPlan;
  fixed: string[];
  warnings: string[];
}

const CONTROL_CHARS_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
const HTML_TAG_RE = /<\/?[a-zA-Z][^>]*>/g;
const URL_RE = /\b(?:https?:\/\/|www\.)\S+/gi;

function sanitizeText(raw: unknown, maxLen: number): { value: string; changed: boolean } {
  if (typeof raw !== 'string') {
    return { value: '', changed: raw !== undefined && raw !== null };
  }
  const withoutControls = raw.replace(CONTROL_CHARS_RE, '');
  const withoutHtml = withoutControls.replace(HTML_TAG_RE, '');
  const withoutUrls = withoutHtml.replace(URL_RE, '');
  const collapsed = withoutUrls.replace(/\s+/g, ' ').trim();
  const clipped = collapsed.length > maxLen ? collapsed.slice(0, maxLen).trim() : collapsed;
  return {
    value: clipped,
    changed: clipped !== raw,
  };
}

function detectLanguageTag(rawLang: unknown, fallbackIdea?: string, sampleNarration?: string): string {
  if (typeof rawLang === 'string') {
    const clean = rawLang.trim().toLowerCase().replace(/[^a-z0-9-]/g, '');
    if (/^[a-z]{2,3}(?:-[a-z0-9]{2,8})?$/.test(clean)) {
      return clean;
    }
  }
  const probe = `${fallbackIdea ?? ''} ${sampleNarration ?? ''}`;
  if (/[\u0980-\u09FF]/.test(probe)) return 'bn';
  if (/[\u0900-\u097F]/.test(probe)) return 'hi';
  if (/[\u0600-\u06FF]/.test(probe)) return 'ar';
  if (/[\u3040-\u30FF]/.test(probe)) return 'ja';
  if (/[\uAC00-\uD7AF]/.test(probe)) return 'ko';
  if (/[\u4E00-\u9FFF]/.test(probe)) return 'zh';
  return 'en';
}

function toPacing(raw: unknown): PlanPacing {
  if (raw === 'slow' || raw === 'medium' || raw === 'fast') return raw;
  return 'medium';
}

function toVoice(raw: unknown, hasNarration: boolean): PlanVoice {
  if (raw === 'user' || raw === 'tts' || raw === 'none') return raw;
  return hasNarration ? 'tts' : 'none';
}

function clampBeatSeconds(raw: unknown): number {
  const num = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : NaN;
  if (!Number.isFinite(num)) return 4;
  return roundOneDecimal(Math.min(30, Math.max(1, num)));
}

function sumSeconds(beats: readonly Beat[]): number {
  return roundOneDecimal(beats.reduce((acc, b) => acc + b.seconds, 0));
}

function rescaleBeatsToTarget(beats: Beat[], targetSec: number): Beat[] {
  const safeTarget = roundOneDecimal(
    Math.min(PLAN_LIMITS.maxSeconds, Math.max(PLAN_LIMITS.minSeconds, targetSec))
  );
  const currentTotal = sumSeconds(beats);
  if (currentTotal <= 0) return beats;

  const hookMin = beats.length > 0 && safeTarget >= beats.length + 1 ? 2 : 1;
  const minFor = (idx: number) => (idx === 0 ? hookMin : 1);

  const scaled = beats.map((b, idx) => {
    const raw = (b.seconds / currentTotal) * safeTarget;
    return {
      ...b,
      seconds: roundOneDecimal(Math.min(30, Math.max(minFor(idx), raw))),
    };
  });

  // Correct rounding/clamping remainder deterministically while respecting min/max bounds.
  let diff = roundOneDecimal(safeTarget - sumSeconds(scaled));
  let guard = 0;
  while (Math.abs(diff) >= 0.05 && guard < 120) {
    guard += 1;
    let progressed = false;
    const step = diff > 0 ? 0.1 : -0.1;

    // Prefer adjusting non-hook beats first, starting from the longest when shrinking or shortest when growing.
    const order = scaled
      .map((b, idx) => ({ idx, sec: b.seconds }))
      .sort((a, b) => {
        if (diff < 0) return b.sec - a.sec || b.idx - a.idx;
        return a.sec - b.sec || b.idx - a.idx;
      });

    for (const candidate of order) {
      const idx = candidate.idx;
      const next = roundOneDecimal(scaled[idx].seconds + step);
      if (next >= minFor(idx) && next <= 30) {
        scaled[idx].seconds = next;
        diff = roundOneDecimal(safeTarget - sumSeconds(scaled));
        progressed = true;
        break;
      }
    }
    if (!progressed) break;
  }

  return scaled;
}

function defaultBeatTitle(index: number, total: number): string {
  if (index === 0) return 'Hook';
  if (index === total - 1) return 'Closing beat';
  return `Beat ${index + 1}`;
}

function hasUnknownKeys(obj: Record<string, unknown>, allowed: readonly string[]): boolean {
  const allowedSet = new Set(allowed);
  return Object.keys(obj).some((k) => !allowedSet.has(k));
}

export function normalizePlan(rawInput: unknown, ctx: NormalizeContext = {}): NormalizePlanResult {
  const fixed: string[] = [];
  const warnings: string[] = [];

  const root =
    rawInput && typeof rawInput === 'object' && !Array.isArray(rawInput)
      ? (rawInput as Record<string, unknown>)
      : {};

  if (
    hasUnknownKeys(root, [
      'v',
      'language',
      'title',
      'logline',
      'format',
      'tone',
      'style',
      'beats',
      'needs',
      'assumptions',
      'questions',
    ])
  ) {
    fixed.push('Removed extra top-level fields');
  }

  const rawBeats = Array.isArray(root.beats) ? root.beats : [];
  const seenKeys = new Set<string>();
  const cleanedBeats: Beat[] = [];

  for (let i = 0; i < rawBeats.length; i += 1) {
    const item = rawBeats[i];
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      fixed.push(`Dropped invalid beat entry at position ${i + 1}`);
      continue;
    }
    const r = item as Record<string, unknown>;
    if (hasUnknownKeys(r, ['id', 'title', 'seconds', 'narration', 'visuals', 'camera'])) {
      fixed.push(`Removed extra fields from beat ${i + 1}`);
    }

    const narrationClean = sanitizeText(r.narration, 320);
    const visualsClean = sanitizeText(r.visuals, 280);
    const cameraClean = r.camera !== undefined ? sanitizeText(r.camera, 120) : { value: '', changed: false };
    const titleClean = sanitizeText(r.title, 40);

    if (!narrationClean.value && !visualsClean.value) {
      fixed.push(`Removed empty beat ${i + 1}`);
      continue;
    }

    const dupSignature = `${narrationClean.value.toLowerCase()}||${visualsClean.value.toLowerCase()}`;
    if (seenKeys.has(dupSignature)) {
      fixed.push(`Removed duplicate beat ${i + 1}`);
      continue;
    }
    seenKeys.add(dupSignature);

    if (narrationClean.changed && typeof r.narration === 'string' && r.narration !== narrationClean.value) {
      fixed.push(`Cleaned narration text in beat ${cleanedBeats.length + 1}`);
    }
    if (visualsClean.changed && typeof r.visuals === 'string' && r.visuals !== visualsClean.value) {
      fixed.push(`Cleaned visuals text in beat ${cleanedBeats.length + 1}`);
    }

    const seconds = clampBeatSeconds(r.seconds);
    if (typeof r.seconds !== 'number' || roundOneDecimal(r.seconds) !== seconds) {
      fixed.push(`Clamped duration of beat ${cleanedBeats.length + 1} to ${seconds}s`);
    }

    const beat: Beat = {
      id: `b${cleanedBeats.length + 1}`,
      title: titleClean.value || defaultBeatTitle(cleanedBeats.length, Math.max(2, rawBeats.length)),
      seconds,
      narration: narrationClean.value,
      visuals: visualsClean.value || 'Focused vertical frame with gentle camera movement.',
    };
    if (cameraClean.value) {
      beat.camera = cameraClean.value;
    }
    cleanedBeats.push(beat);
  }

  if (cleanedBeats.length > PLAN_LIMITS.maxBeats) {
    cleanedBeats.length = PLAN_LIMITS.maxBeats;
    fixed.push(`Trimmed beats to maximum of ${PLAN_LIMITS.maxBeats}`);
  }

  if (cleanedBeats.length === 0) {
    cleanedBeats.push(
      {
        id: 'b1',
        title: 'Hook',
        seconds: 4,
        narration: '',
        visuals: 'Opening vertical shot introducing the core subject in motion.',
      },
      {
        id: 'b2',
        title: 'Closing beat',
        seconds: 4,
        narration: '',
        visuals: 'Clean payoff shot holding on the final result.',
      }
    );
    fixed.push('Added minimum placeholder beats because none were usable');
  } else if (cleanedBeats.length === 1) {
    cleanedBeats.push({
      id: 'b2',
      title: 'Closing beat',
      seconds: 4,
      narration: '',
      visuals: 'Clean closing shot holding on the outcome.',
    });
    fixed.push('Added a closing beat to meet the 2-beat minimum');
  }

  const narrationSample = cleanedBeats.map((b) => b.narration).join(' ');
  const language = detectLanguageTag(ctx.language ?? root.language, ctx.idea, narrationSample);
  if (root.language !== language) {
    fixed.push(`Normalized language tag to "${language}"`);
  }

  // Reassign stable sequential IDs
  const beatsWithIds: Beat[] = cleanedBeats.map((b, idx) => {
    const expectedId = `b${idx + 1}`;
    const original = rawBeats[idx] as Record<string, unknown> | undefined;
    if (original && typeof original.id === 'string' && original.id !== expectedId) {
      // Only note when user/AI supplied a different id
    }
    return {
      ...b,
      id: expectedId,
      title: b.title || defaultBeatTitle(idx, cleanedBeats.length),
    };
  });

  // Raise beat seconds to fit spoken narration when the total still fits within 60s.
  let workingBeats = beatsWithIds.map((b) => ({ ...b }));
  const totalBeforeSpeech = sumSeconds(workingBeats);
  let speechAdjustedTotal = totalBeforeSpeech;

  for (let i = 0; i < workingBeats.length; i += 1) {
    const beat = workingBeats[i];
    if (!beat.narration) continue;
    const est = estimateSpeechSeconds(beat.narration, language);
    if (est > beat.seconds) {
      const needed = roundOneDecimal(Math.min(30, est));
      const delta = roundOneDecimal(needed - beat.seconds);
      if (delta > 0 && speechAdjustedTotal + delta <= PLAN_LIMITS.maxSeconds) {
        workingBeats[i] = { ...beat, seconds: needed };
        speechAdjustedTotal = roundOneDecimal(speechAdjustedTotal + delta);
        fixed.push(`Extended beat ${i + 1} to ${needed}s to fit spoken narration`);
      }
    }
  }

  // Rescale when targetDurationSec (±15%), numeric durationPref, or out of [8, 60] range.
  let durationPref = ctx.durationPref;
  if (durationPref !== 15 && durationPref !== 30 && durationPref !== 60) {
    durationPref = 'auto';
  }

  const hasVoiceTarget =
    typeof ctx.targetDurationSec === 'number' &&
    Number.isFinite(ctx.targetDurationSec) &&
    ctx.targetDurationSec > 0;
  const clampedVoiceTarget = hasVoiceTarget
    ? roundOneDecimal(
        Math.min(PLAN_LIMITS.maxSeconds, Math.max(PLAN_LIMITS.minSeconds, ctx.targetDurationSec!))
      )
    : null;

  let currentTotal = sumSeconds(workingBeats);
  if (clampedVoiceTarget !== null) {
    const deviationRatio = Math.abs(currentTotal - clampedVoiceTarget) / clampedVoiceTarget;
    if (deviationRatio > 0.15) {
      workingBeats = rescaleBeatsToTarget(workingBeats, clampedVoiceTarget);
      currentTotal = sumSeconds(workingBeats);
      fixed.push(`Adjusted beat durations to ${currentTotal}s to match voice (${clampedVoiceTarget}s)`);
    } else if (currentTotal > PLAN_LIMITS.maxSeconds) {
      workingBeats = rescaleBeatsToTarget(workingBeats, PLAN_LIMITS.maxSeconds);
      currentTotal = sumSeconds(workingBeats);
      fixed.push(`Capped total duration to ${PLAN_LIMITS.maxSeconds}s`);
    } else if (currentTotal < PLAN_LIMITS.minSeconds) {
      workingBeats = rescaleBeatsToTarget(workingBeats, PLAN_LIMITS.minSeconds);
      currentTotal = sumSeconds(workingBeats);
      fixed.push(`Extended total duration to ${PLAN_LIMITS.minSeconds}s minimum`);
    }
  } else if (typeof durationPref === 'number' && Math.abs(currentTotal - durationPref) > 0.05) {
    workingBeats = rescaleBeatsToTarget(workingBeats, durationPref);
    currentTotal = sumSeconds(workingBeats);
    fixed.push(`Rescaled beat durations to ${currentTotal}s for ${durationPref}s target`);
  } else if (currentTotal > PLAN_LIMITS.maxSeconds) {
    workingBeats = rescaleBeatsToTarget(workingBeats, PLAN_LIMITS.maxSeconds);
    currentTotal = sumSeconds(workingBeats);
    fixed.push(`Capped total duration to ${PLAN_LIMITS.maxSeconds}s`);
  } else if (currentTotal < PLAN_LIMITS.minSeconds) {
    workingBeats = rescaleBeatsToTarget(workingBeats, PLAN_LIMITS.minSeconds);
    currentTotal = sumSeconds(workingBeats);
    fixed.push(`Extended total duration to ${PLAN_LIMITS.minSeconds}s minimum`);
  }

  // Emit warnings for any beat whose narration is still longer than its allotted time.
  for (let i = 0; i < workingBeats.length; i += 1) {
    const beat = workingBeats[i];
    if (!beat.narration) continue;
    const est = estimateSpeechSeconds(beat.narration, language);
    if (est > beat.seconds + 0.1) {
      warnings.push(`Beat ${i + 1} narration is longer than its time`);
    }
  }

  // Build top-level fields safely.
  const rawStyle =
    root.style && typeof root.style === 'object' && !Array.isArray(root.style)
      ? (root.style as Record<string, unknown>)
      : {};
  const rawNeeds =
    root.needs && typeof root.needs === 'object' && !Array.isArray(root.needs)
      ? (root.needs as Record<string, unknown>)
      : {};

  const titleSan = sanitizeText(root.title, 60);
  const loglineSan = sanitizeText(root.logline, 160);
  const toneSan = sanitizeText(root.tone, 60);
  const lookSan = sanitizeText(rawStyle.look, 200);

  const paletteRaw = Array.isArray(rawStyle.palette) ? rawStyle.palette : [];
  const palette: string[] = [];
  for (const entry of paletteRaw) {
    const clean = sanitizeText(entry, 32).value;
    if (clean && !palette.includes(clean)) {
      palette.push(clean);
    }
    if (palette.length >= 5) break;
  }
  if (palette.length === 0) {
    palette.push('#0f172a', '#f5c451', '#f8fafc');
  }

  const assumptionsRaw = Array.isArray(root.assumptions) ? root.assumptions : [];
  const assumptions: string[] = [];
  for (const entry of assumptionsRaw) {
    const clean = sanitizeText(entry, 180).value;
    if (clean && !assumptions.includes(clean)) {
      assumptions.push(clean);
    }
    if (assumptions.length >= 5) break;
  }

  const questionsRaw = Array.isArray(root.questions) ? root.questions : [];
  const questions: string[] = [];
  for (const entry of questionsRaw) {
    const clean = sanitizeText(entry, 180).value;
    if (clean && !questions.includes(clean)) {
      questions.push(clean);
    }
    if (questions.length >= 3) break;
  }

  const hasNarration = workingBeats.some((b) => b.narration.length > 0);
  const characters = Boolean(rawNeeds.characters);
  const charactersNote = characters ? sanitizeText(rawNeeds.charactersNote, 160).value : '';

  const candidatePlan: VideoPlan = {
    v: 1,
    language,
    title: titleSan.value || 'Untitled Video Plan',
    logline: loglineSan.value || 'A concise vertical video telling one clear idea.',
    format: {
      aspect: '9:16',
      durationSec: roundOneDecimal(sumSeconds(workingBeats)),
    },
    tone: toneSan.value || 'clear, engaging',
    style: {
      look: lookSan.value || 'Clean, high-contrast vertical framing with smooth motion.',
      palette,
      pacing: toPacing(rawStyle.pacing),
    },
    beats: workingBeats,
    needs: {
      characters,
      ...(charactersNote ? { charactersNote } : {}),
      voice: ctx.voiceMode ?? toVoice(rawNeeds.voice, hasNarration),
    },
    assumptions,
    ...(questions.length > 0 ? { questions } : {}),
  };

  if (root.v !== 1) fixed.push('Set plan schema version to 1');
  if (
    !root.format ||
    typeof root.format !== 'object' ||
    (root.format as Record<string, unknown>).aspect !== '9:16'
  ) {
    fixed.push('Set aspect ratio to 9:16');
  }
  const prevDuration =
    root.format && typeof root.format === 'object'
      ? (root.format as Record<string, unknown>).durationSec
      : undefined;
  if (typeof prevDuration !== 'number' || roundOneDecimal(prevDuration) !== candidatePlan.format.durationSec) {
    fixed.push(`Synced durationSec to ${candidatePlan.format.durationSec}s`);
  }

  // Deduplicate fixed/warnings deterministically
  const uniqueFixed = Array.from(new Set(fixed));
  const uniqueWarnings = Array.from(new Set(warnings));

  // Final strict schema invariant check
  const verified = VideoPlanSchema.parse(candidatePlan);

  return {
    plan: verified,
    fixed: uniqueFixed,
    warnings: uniqueWarnings,
  };
}
