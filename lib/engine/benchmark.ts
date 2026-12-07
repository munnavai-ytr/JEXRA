import { getDimensionsForAspect } from '@/lib/sceneSchema';
import { AspectRatio } from '@/lib/types';
import { compileAndPolishBlueprint } from '@/services/engine';
import { classifyTextRole } from './components/helpers';
import { ENGINE_LOOKS, LOOK_IDS, measureMinLookSurfaceContrast } from './looks';
import {
  countDistinctMotionTypes,
  getEarliestForegroundChange,
  isTextOnlyScene,
} from './motionUtils';
import { inspectSceneQuality } from './quality';
import { SAMPLE_YOUTUBE_BLUEPRINT } from './sampleBlueprint';
import { isCardFreeFamily } from './sceneKinds';
import { REFERENCE_S } from './tokens';

export interface VisualBaselineMetrics {
  headlineRatio: number;
  bodyRatio: number;
  heroSizeRatio: number;
  inkCoverage: number;
  textOnlyShare: number;
  motionTypesAvg: number;
  kindVariety: number;
  cardFreeShare: number;
  consecutiveFamilyRepeats: number;
  minFamiliesPer8: number;
  minLookContrast: number;
  posterHeadlineRatio: number;
  statNumeralRatio: number;
}

export const BEFORE_VISUAL_BASELINE: VisualBaselineMetrics = {
  headlineRatio: 0.05,
  bodyRatio: 0.028,
  heroSizeRatio: 0.059,
  inkCoverage: 0.09,
  textOnlyShare: 0.25,
  motionTypesAvg: 1.2,
  kindVariety: 10,
  cardFreeShare: 0,
  consecutiveFamilyRepeats: 6,
  minFamiliesPer8: 1,
  minLookContrast: 4.5,
  posterHeadlineRatio: 0.05,
  statNumeralRatio: 0.09,
};

export interface VisualShotMetric {
  index: number;
  kind: string;
  layoutFamily: string;
  cardFree: boolean;
  headlineRatio: number | null;
  bodyRatio: number | null;
  heroSizeRatio: number;
  inkCoverage: number;
  motionTypes: number;
  firstChangeSec: number;
  textOnly: boolean;
  passed: boolean;
}

export interface AspectVisualBenchmark {
  aspect: AspectRatio;
  shotCount: number;
  passedCount: number;
  avgHeadlineRatio: number;
  avgBodyRatio: number;
  avgHeroSizeRatio: number;
  avgInkCoverage: number;
  textOnlyShare: number;
  avgMotionTypes: number;
  maxFirstChangeSec: number;
  kindVariety: number;
  cardFreeShare: number;
  consecutiveFamilyRepeats: number;
  minFamiliesPer8: number;
  posterHeadlineRatio: number;
  statNumeralRatio: number;
  shots: VisualShotMetric[];
}

export interface VisualMetricsReport {
  generatedAt: string;
  timeMs: number;
  activeLookId: string;
  minLookContrast: number;
  before: VisualBaselineMetrics;
  after: VisualBaselineMetrics;
  aspects: AspectVisualBenchmark[];
}

const ALL_ASPECTS: AspectRatio[] = ['9:16', '16:9', '1:1', '4:5'];

function avg(nums: number[]): number {
  if (nums.length === 0) return 0;
  return nums.reduce((a, b) => a + b, 0) / nums.length;
}

function computeMinFamiliesPer8(families: string[]): number {
  if (families.length === 0) return 0;
  if (families.length <= 8) return new Set(families).size;
  let minCount = Infinity;
  for (let i = 0; i <= families.length - 8; i++) {
    minCount = Math.min(minCount, new Set(families.slice(i, i + 8)).size);
  }
  return Number.isFinite(minCount) ? minCount : new Set(families).size;
}

function measureShotHeroRatio(scene: {
  layers: Array<{
    id: string;
    type: string;
    size?: number;
    fontSize?: number;
    w?: number;
    h?: number;
    x?: number;
    y?: number;
    x2?: number;
    y2?: number;
  }>;
}): number {
  let maxRatio = 0;
  for (const l of scene.layers) {
    if (l.id.startsWith('motif_')) continue;
    if ((l.type === 'icon' || l.type === 'path') && l.size) {
      maxRatio = Math.max(maxRatio, l.size / REFERENCE_S);
    } else if (l.type === 'text' && /^(stat_num_|numlist_num_)/.test(l.id) && l.fontSize) {
      maxRatio = Math.max(maxRatio, l.fontSize / REFERENCE_S);
    } else if (l.type === 'line' && /^(tl_line|div_numlist)_/.test(l.id)) {
      const span = Math.hypot((l.x2 ?? l.x ?? 0) - (l.x ?? 0), (l.y2 ?? l.y ?? 0) - (l.y ?? 0));
      maxRatio = Math.max(maxRatio, span);
    } else if (
      l.type === 'shape' &&
      /^(phone|browser|window)_shell|^(bchart_track|lchart_bg|chk_bg|step_card|cmp_a|tc_l|flow_n|sg_card|card|frame|pill_bg|tbl_row|vs_zone|csplit_top|poster_accent|cmp_vs_bg)_/.test(
        l.id
      ) &&
      l.w
    ) {
      maxRatio = Math.max(maxRatio, l.w);
    }
  }
  return Number(maxRatio.toFixed(3));
}

export async function computeVisualMetrics(): Promise<VisualMetricsReport> {
  const t0 = performance.now();
  const aspects: AspectVisualBenchmark[] = [];
  let activeLookId = String(SAMPLE_YOUTUBE_BLUEPRINT.look || 'midnight');

  for (const aspect of ALL_ASPECTS) {
    const compiled = await compileAndPolishBlueprint({
      blueprint: SAMPLE_YOUTUBE_BLUEPRINT,
      aspect,
      resolution: '720p',
      targetSeconds: 56,
    });
    const dims = getDimensionsForAspect(aspect, '720p');
    void dims;
    activeLookId = String(SAMPLE_YOUTUBE_BLUEPRINT.look || activeLookId);

    const posterHeadlines: number[] = [];
    const statNumerals: number[] = [];

    const shots: VisualShotMetric[] = compiled.sceneDoc.scenes.map((sc, idx) => {
      const q = inspectSceneQuality(compiled.sceneDoc.meta, sc);
      const layoutFamily = sc.layoutFamily || 'poster';
      const cardFree =
        typeof sc.cardFree === 'boolean' ? sc.cardFree : isCardFreeFamily(layoutFamily);

      const headlineRatios: number[] = [];
      const bodyRatios: number[] = [];
      for (const l of sc.layers) {
        if (l.type !== 'text' || !l.fontSize) continue;
        const role = classifyTextRole(l.id);
        const ratio = l.fontSize / REFERENCE_S;
        if (role === 'headline' || role === 'display' || role === 'title') {
          headlineRatios.push(ratio);
        } else if (role === 'body' || role === 'uiMock') {
          bodyRatios.push(ratio);
        }
        if (layoutFamily === 'poster' && /^title_poster(_|$)/.test(l.id)) {
          posterHeadlines.push(ratio);
        }
        if (
          layoutFamily === 'stat-poster' &&
          (/^stat_num(_|$)/.test(l.id) || role === 'display')
        ) {
          statNumerals.push(ratio);
        }
      }

      const headlineRatio =
        headlineRatios.length > 0 ? Number(Math.max(...headlineRatios).toFixed(3)) : null;
      const bodyRatio =
        bodyRatios.length > 0 ? Number(avg(bodyRatios).toFixed(3)) : null;

      return {
        index: idx + 1,
        kind: sc.kind || 'statement',
        layoutFamily,
        cardFree,
        headlineRatio,
        bodyRatio,
        heroSizeRatio: measureShotHeroRatio(sc),
        inkCoverage: q.inkCoverage,
        motionTypes: countDistinctMotionTypes(sc),
        firstChangeSec: Number(getEarliestForegroundChange(sc).toFixed(2)),
        textOnly: isTextOnlyScene(sc),
        passed: q.passed,
      };
    });

    const headlineVals = shots
      .map((s) => s.headlineRatio)
      .filter((v): v is number => v !== null);
    const bodyVals = shots
      .map((s) => s.bodyRatio)
      .filter((v): v is number => v !== null);
    const kindVariety = new Set(shots.map((s) => s.kind)).size;
    const textOnlyCount = shots.filter((s) => s.textOnly).length;
    const cardFreeCount = shots.filter((s) => s.cardFree).length;
    const families = shots.map((s) => s.layoutFamily);
    let consecutiveFamilyRepeats = 0;
    for (let i = 1; i < families.length; i++) {
      if (families[i] === families[i - 1]) consecutiveFamilyRepeats += 1;
    }

    aspects.push({
      aspect,
      shotCount: shots.length,
      passedCount: shots.filter((s) => s.passed).length,
      avgHeadlineRatio: Number(avg(headlineVals).toFixed(3)),
      avgBodyRatio: Number(avg(bodyVals).toFixed(3)),
      avgHeroSizeRatio: Number(avg(shots.map((s) => s.heroSizeRatio)).toFixed(3)),
      avgInkCoverage: Number(avg(shots.map((s) => s.inkCoverage)).toFixed(3)),
      textOnlyShare: Number((textOnlyCount / Math.max(1, shots.length)).toFixed(3)),
      avgMotionTypes: Number(avg(shots.map((s) => s.motionTypes)).toFixed(2)),
      maxFirstChangeSec: Number(
        Math.max(0, ...shots.map((s) => s.firstChangeSec)).toFixed(2)
      ),
      kindVariety,
      cardFreeShare: Number((cardFreeCount / Math.max(1, shots.length)).toFixed(3)),
      consecutiveFamilyRepeats,
      minFamiliesPer8: computeMinFamiliesPer8(families),
      posterHeadlineRatio: Number(avg(posterHeadlines).toFixed(3)),
      statNumeralRatio: Number(avg(statNumerals).toFixed(3)),
      shots,
    });
  }

  const minLookContrast = Number(
    Math.min(...LOOK_IDS.map((id) => measureMinLookSurfaceContrast(ENGINE_LOOKS[id]))).toFixed(2)
  );

  const after: VisualBaselineMetrics = {
    headlineRatio: Number(avg(aspects.map((a) => a.avgHeadlineRatio)).toFixed(3)),
    bodyRatio: Number(avg(aspects.map((a) => a.avgBodyRatio)).toFixed(3)),
    heroSizeRatio: Number(avg(aspects.map((a) => a.avgHeroSizeRatio)).toFixed(3)),
    inkCoverage: Number(avg(aspects.map((a) => a.avgInkCoverage)).toFixed(3)),
    textOnlyShare: Number(avg(aspects.map((a) => a.textOnlyShare)).toFixed(3)),
    motionTypesAvg: Number(avg(aspects.map((a) => a.avgMotionTypes)).toFixed(2)),
    kindVariety: Math.max(...aspects.map((a) => a.kindVariety)),
    cardFreeShare: Number(avg(aspects.map((a) => a.cardFreeShare)).toFixed(3)),
    consecutiveFamilyRepeats: Math.max(...aspects.map((a) => a.consecutiveFamilyRepeats)),
    minFamiliesPer8: Math.min(...aspects.map((a) => a.minFamiliesPer8)),
    minLookContrast,
    posterHeadlineRatio: Number(avg(aspects.map((a) => a.posterHeadlineRatio)).toFixed(3)),
    statNumeralRatio: Number(avg(aspects.map((a) => a.statNumeralRatio)).toFixed(3)),
  };

  return {
    generatedAt: new Date().toISOString(),
    timeMs: Math.round(performance.now() - t0),
    activeLookId,
    minLookContrast,
    before: BEFORE_VISUAL_BASELINE,
    after,
    aspects,
  };
}
