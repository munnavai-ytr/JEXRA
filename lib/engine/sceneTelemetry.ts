import type { SceneTelemetryEntry } from '@/lib/types';

export interface TelemetrySceneInput {
  id: string;
  transition?: string;
  transitionIn?: string;
  transitionOut?: string;
  camera?: string;
  composition?: { layout?: string };
  layout?: string;
  motion?:
    | string
    | {
        entrance?: string;
        idle?: string;
        emphasis?: string;
        exit?: string;
      };
}

export interface SceneTelemetrySummary {
  sceneTelemetry: SceneTelemetryEntry[];
  layoutConsecutiveRepeats: number;
  layoutMaxRepeatStreak: number;
  opacityOnlyScenesCount: number;
  apiHelpersCalled: string[];
}

const HELPER_PATTERNS: Array<{ name: string; re: RegExp }> = [
  { name: 'api.getSafeRect', re: /\bapi\s*\.\s*getSafeRect\b/g },
  { name: 'api.layout', re: /\bapi\s*\.\s*layout(?:\s*\.\s*[A-Za-z_$][A-Za-z0-9_$]*)?/g },
  { name: 'api.cam', re: /\bapi\s*\.\s*cam(?:\s*\.\s*[A-Za-z_$][A-Za-z0-9_$]*)?/g },
  { name: 'api.shot', re: /\bapi\s*\.\s*shot(?:\s*\.\s*[A-Za-z_$][A-Za-z0-9_$]*)?/g },
  { name: 'api.actor', re: /\bapi\s*\.\s*actor(?:\s*\.\s*[A-Za-z_$][A-Za-z0-9_$]*)?/g },
  { name: 'api.light', re: /\bapi\s*\.\s*light(?:\s*\.\s*[A-Za-z_$][A-Za-z0-9_$]*)?/g },
  { name: 'api.transition', re: /\bapi\s*\.\s*transition(?:\s*\.\s*[A-Za-z_$][A-Za-z0-9_$]*)?/g },
  { name: 'api.motion', re: /\bapi\s*\.\s*motion(?:\s*\.\s*[A-Za-z_$][A-Za-z0-9_$]*)?/g },
  { name: 'api.sceneTiming', re: /\bapi\s*\.\s*sceneTiming\b/g },
  { name: 'api.drawCard', re: /\bapi\s*\.\s*drawCard\b/g },
  { name: 'api.drawTextInRect', re: /\bapi\s*\.\s*drawTextInRect\b/g },
  { name: 'api.drawTextBox', re: /\bapi\s*\.\s*drawTextBox\b/g },
  { name: 'api.drawProgressRing', re: /\bapi\s*\.\s*drawProgressRing\b/g },
  { name: 'api.drawCoverImage', re: /\bapi\s*\.\s*drawCoverImage\b/g },
  { name: 'api.drawGridBackground', re: /\bapi\s*\.\s*drawGridBackground\b/g },
  { name: 'api.drawGlowOrb', re: /\bapi\s*\.\s*drawGlowOrb\b/g },
];

function stripCommentsAndStringsForScan(code: string): string {
  return String(code || '')
    .replace(/\/\/[^\n]*/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ');
}

/**
 * Extracts all deterministic `api.*` runtime helper identifiers referenced in generated renderFrame code.
 */
export function extractCalledApiHelpers(code?: string): string[] {
  if (!code || !code.trim()) return [];
  const cleaned = stripCommentsAndStringsForScan(code);
  const found = new Set<string>();
  for (const { re } of HELPER_PATTERNS) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(cleaned)) !== null) {
      found.add(m[0].replace(/\s+/g, ''));
    }
  }
  return Array.from(found).sort();
}

function summarizeMotionLabel(motion: TelemetrySceneInput['motion']): string {
  if (!motion) return 'none';
  if (typeof motion === 'string') return motion.trim().slice(0, 64) || 'none';
  const parts = [motion.entrance, motion.idle, motion.emphasis]
    .map((p) => (typeof p === 'string' ? p.trim() : ''))
    .filter(Boolean);
  if (parts.length === 0) return 'none';
  return parts.join(' / ').slice(0, 80);
}

function isOpacityOnlyTransitionName(name: string): boolean {
  const clean = (name || '').trim().toLowerCase();
  return !clean || clean === 'crossfade' || clean === 'fade' || clean === 'dissolve' || clean === 'none';
}

/**
 * Computes per-scene structural telemetry (planned layout/camera/transitions/motion + executed api.* helpers)
 * plus consecutive layout repeat streak and opacity-only transition count. Never captures prompt or script text.
 */
export function computeSceneTelemetrySummary(
  scenes: TelemetrySceneInput[],
  generatedCode?: string
): SceneTelemetrySummary {
  const globalHelpers = extractCalledApiHelpers(generatedCode);
  const usesTransitionHelper = globalHelpers.some((h) => h.startsWith('api.transition'));
  const codeText = stripCommentsAndStringsForScan(generatedCode || '');

  // Check if generated code also references non-opacity clip/slide transitions manually when api.transition isn't used
  const hasManualGeometricTransition =
    usesTransitionHelper ||
    (/\bsceneTiming\b/.test(codeText) && /\bctx\.clip\s*\(/.test(codeText));

  let layoutConsecutiveRepeats = 0;
  let currentStreak = 1;
  let layoutMaxRepeatStreak = scenes.length > 0 ? 1 : 0;
  let opacityOnlyScenesCount = 0;

  const sceneTelemetry: SceneTelemetryEntry[] = scenes.map((sc, i) => {
    const layout = (sc.layout || sc.composition?.layout || 'default').trim().toLowerCase() || 'default';
    const camera = (sc.camera || 'none').trim().toLowerCase() || 'none';
    const transitionIn = (sc.transitionIn || sc.transition || 'crossfade').trim().toLowerCase() || 'crossfade';
    const transitionOut = (sc.transitionOut || 'crossfade').trim().toLowerCase() || 'crossfade';
    const motion = summarizeMotionLabel(sc.motion);

    if (i > 0) {
      const prevLayout =
        (scenes[i - 1].layout || scenes[i - 1].composition?.layout || 'default').trim().toLowerCase() ||
        'default';
      if (layout === prevLayout) {
        layoutConsecutiveRepeats += 1;
        currentStreak += 1;
        if (currentStreak > layoutMaxRepeatStreak) {
          layoutMaxRepeatStreak = currentStreak;
        }
      } else {
        currentStreak = 1;
      }
    }

    const plannedOpacityOnly =
      isOpacityOnlyTransitionName(transitionIn) && isOpacityOnlyTransitionName(transitionOut);

    if (!usesTransitionHelper && !hasManualGeometricTransition) {
      // Code only uses opacity-based sceneTiming (or static crossfade)
      opacityOnlyScenesCount += 1;
    } else if (plannedOpacityOnly) {
      opacityOnlyScenesCount += 1;
    }

    return {
      sceneId: String(sc.id || `scene_${i + 1}`).slice(0, 48),
      layout,
      camera,
      transitionIn,
      transitionOut,
      motion,
      apiHelpersUsed: globalHelpers,
    };
  });

  return {
    sceneTelemetry,
    layoutConsecutiveRepeats,
    layoutMaxRepeatStreak,
    opacityOnlyScenesCount,
    apiHelpersCalled: globalHelpers,
  };
}
