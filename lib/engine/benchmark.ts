import { getDimensionsForAspect } from '@/lib/sceneSchema';
import { AspectRatio } from '@/lib/types';
import { compileAndPolishBlueprint } from '@/services/engine';
import { classifyTextRole } from './components/helpers';
import {
  countDistinctMotionTypes,
  getEarliestForegroundChange,
  isTextOnlyScene,
} from './motionUtils';
import { inspectSceneQuality } from './quality';
import { SAMPLE_YOUTUBE_BLUEPRINT } from './sampleBlueprint';
import { REFERENCE_S } from './tokens';

export interface VisualBaselineMetrics {
  headlineRatio: number;
  bodyRatio: number;
  heroSizeRatio: number;
  inkCoverage: number;
  textOnlyShare: number;
  motionTypesAvg: number;
  kindVariety: number;
}

export const BEFORE_VISUAL_BASELINE: VisualBaselineMetrics = {
  headlineRatio: 0.05,
  bodyRatio: 0.028,
  heroSizeRatio: 0.059,
  inkCoverage: 0.09,
  textOnlyShare: 0.25,
  motionTypesAvg: 1.2,
  kindVariety: 10,
};

export interface VisualShotMetric {
  index: number;
  kind: string;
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
  shots: VisualShotMetric[];
}

export interface VisualMetricsReport {
  generatedAt: string;
  timeMs: number;
  before: VisualBaselineMetrics;
  after: VisualBaselineMetrics;
  aspects: AspectVisualBenchmark[];
}

const ALL_ASPECTS: AspectRatio[] = ['9:16', '16:9', '1:1', '4:5'];

function avg(nums: number[]): number {
  if (nums.length === 0) return 0;
  return nums.reduce((a, b) => a + b, 0) / nums.length;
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
    } else if (l.type === 'text' && /^stat_num_/.test(l.id) && l.fontSize) {
      maxRatio = Math.max(maxRatio, l.fontSize / REFERENCE_S);
    } else if (l.type === 'line' && /^tl_line_/.test(l.id)) {
      const span = Math.hypot((l.x2 ?? l.x ?? 0) - (l.x ?? 0), (l.y2 ?? l.y ?? 0) - (l.y ?? 0));
      maxRatio = Math.max(maxRatio, span);
    } else if (
      l.type === 'shape' &&
      /^(phone|browser|window)_shell|^(bchart_track|lchart_bg|chk_bg|step_card|cmp_a|tc_l|flow_n|sg_card|card|frame|pill_bg|tbl_row)_/.test(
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

  for (const aspect of ALL_ASPECTS) {
    const compiled = await compileAndPolishBlueprint({
      blueprint: SAMPLE_YOUTUBE_BLUEPRINT,
      aspect,
      resolution: '720p',
      targetSeconds: 56,
    });
    const dims = getDimensionsForAspect(aspect, '720p');
    void dims;

    const shots: VisualShotMetric[] = compiled.sceneDoc.scenes.map((sc, idx) => {
      const q = inspectSceneQuality(compiled.sceneDoc.meta, sc);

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
      }

      const headlineRatio =
        headlineRatios.length > 0 ? Number(Math.max(...headlineRatios).toFixed(3)) : null;
      const bodyRatio =
        bodyRatios.length > 0 ? Number(avg(bodyRatios).toFixed(3)) : null;

      return {
        index: idx + 1,
        kind: sc.kind || 'statement',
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
      shots,
    });
  }

  const after: VisualBaselineMetrics = {
    headlineRatio: Number(avg(aspects.map((a) => a.avgHeadlineRatio)).toFixed(3)),
    bodyRatio: Number(avg(aspects.map((a) => a.avgBodyRatio)).toFixed(3)),
    heroSizeRatio: Number(avg(aspects.map((a) => a.avgHeroSizeRatio)).toFixed(3)),
    inkCoverage: Number(avg(aspects.map((a) => a.avgInkCoverage)).toFixed(3)),
    textOnlyShare: Number(avg(aspects.map((a) => a.textOnlyShare)).toFixed(3)),
    motionTypesAvg: Number(avg(aspects.map((a) => a.avgMotionTypes)).toFixed(2)),
    kindVariety: Math.max(...aspects.map((a) => a.kindVariety)),
  };

  return {
    generatedAt: new Date().toISOString(),
    timeMs: Math.round(performance.now() - t0),
    before: BEFORE_VISUAL_BASELINE,
    after,
    aspects,
  };
}
