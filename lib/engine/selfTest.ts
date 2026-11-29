import { AspectRatio } from '@/lib/types';
import { compileAndPolishBlueprint } from '@/services/engine';
import { inspectSceneQuality } from './quality';
import { SAMPLE_YOUTUBE_BLUEPRINT } from './sampleBlueprint';

export interface AspectSelfTestResult {
  aspect: AspectRatio;
  passed: boolean;
  sceneCount: number;
  qualityFixes: number;
  durationSec: number;
  failures: string[];
  timeMs: number;
}

export interface EngineSelfTestReport {
  allPassed: boolean;
  totalTimeMs: number;
  aspects: AspectSelfTestResult[];
}

const ALL_ASPECTS: AspectRatio[] = ['9:16', '16:9', '1:1', '4:5'];

export async function runEngineSelfTest(): Promise<EngineSelfTestReport> {
  const tStart = performance.now();
  const aspects: AspectSelfTestResult[] = [];

  for (const aspect of ALL_ASPECTS) {
    const t0 = performance.now();
    const failures: string[] = [];
    let sceneCount = 0;
    let qualityFixes = 0;
    let durationSec = 0;

    try {
      const compiled = await compileAndPolishBlueprint({
        blueprint: SAMPLE_YOUTUBE_BLUEPRINT,
        aspect,
        resolution: '720p',
        targetSeconds: 56,
      });
      sceneCount = compiled.sceneDoc.scenes.length;
      qualityFixes = compiled.qualityFixes;
      durationSec = compiled.sceneDoc.meta.totalDuration;

      for (let i = 0; i < compiled.sceneDoc.scenes.length; i++) {
        const sc = compiled.sceneDoc.scenes[i];
        const q = inspectSceneQuality(compiled.sceneDoc.meta, sc);
        if (!q.passed) {
          const flags = [
            q.clipped ? 'clipped' : '',
            q.overlapping ? 'overlap' : '',
            q.tinyFont ? 'tinyFont' : '',
            q.lowContrast ? 'lowContrast' : '',
            q.blankFrame ? 'blankFrame' : '',
            q.tooShort ? 'tooShort' : '',
          ]
            .filter(Boolean)
            .join(',');
          failures.push(`Scene ${i + 1} (${sc.kind || 'unknown'}): ${flags}`);
        }
      }
    } catch (err) {
      failures.push(err instanceof Error ? err.message : String(err));
    }

    aspects.push({
      aspect,
      passed: failures.length === 0 && sceneCount >= 12,
      sceneCount,
      qualityFixes,
      durationSec,
      failures,
      timeMs: Math.round(performance.now() - t0),
    });
  }

  return {
    allPassed: aspects.every((a) => a.passed),
    totalTimeMs: Math.round(performance.now() - tStart),
    aspects,
  };
}
