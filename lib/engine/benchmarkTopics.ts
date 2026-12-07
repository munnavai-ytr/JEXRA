import { classifyTextRole } from '@/lib/engine/components/helpers';
import { computeTextOnlyPercent } from '@/lib/engine/motionUtils';
import { measureInkCoverage, measureLongestStaticRun } from '@/lib/engine/quality';
import { REFERENCE_S } from '@/lib/engine/tokens';
import { AspectRatio, DurationPreset, ProjectMode, VideoResolution } from '@/lib/types';

export interface BenchmarkTopicSpec {
  id: string;
  label: string;
  language: 'bn' | 'en';
  category: 'short' | 'stat' | 'compare' | 'emotional' | 'script';
  mode: ProjectMode;
  title: string;
  text: string;
  duration: DurationPreset;
  customDurationSeconds?: number;
  aspect: AspectRatio;
}

export const BENCHMARK_PAUSE_MS = 6000;

export interface LiveBenchmarkRow {
  id: string;
  label: string;
  language: 'bn' | 'en';
  category: BenchmarkTopicSpec['category'];
  ok: boolean;
  timeSec: number;
  modelUsed: string;
  calls: number;
  attempts: number;
  tokens: number;
  finishReason: string;
  usedFallback: boolean;
  errorClass?: string;
  shots: number;
  kinds: number;
  lengthErrorPct: number;
  textOnlyPct: number;
  avgInkPct: number;
  headPct: number;
  bodyPct: number;
  longestStaticSec: number;
  guardIssues: number;
  qualityFixes: number;
  error?: string;
}

export interface LiveBenchmarkRunSummary {
  ranAt: string;
  qualityMode: 'fast' | 'best';
  model: string;
  completedCount: number;
  passedCount: number;
  overloadedErrors: number;
  rateLimitErrors: number;
  otherErrors: number;
  avgTimeSec: number;
  totalTokens: number;
  avgInkPct: number;
  avgTextOnlyPct: number;
  maxStaticRunSec: number;
  totalGuardIssues: number;
  rows: LiveBenchmarkRow[];
}

export const BENCHMARK_BASELINE_STORAGE_KEY = 'jexra_benchmark_baseline_v1';

export const BENCHMARK_TOPICS: BenchmarkTopicSpec[] = [
  {
    id: 'en-short',
    label: 'EN Short Idea',
    language: 'en',
    category: 'short',
    mode: 'idea',
    title: 'Deep Focus Habits',
    text: 'How to protect your deep focus in a distracted digital world',
    duration: '30s',
    aspect: '9:16',
  },
  {
    id: 'en-stat',
    label: 'EN Stats',
    language: 'en',
    category: 'stat',
    mode: 'idea',
    title: 'Sleep and Memory',
    text: 'Three proven facts on sleep: 8 hours improves memory recall 40%, a 20 minute nap cuts fatigue 34%, and fixed wake times boost focus',
    duration: '30s',
    aspect: '9:16',
  },
  {
    id: 'en-compare',
    label: 'EN Compare',
    language: 'en',
    category: 'compare',
    mode: 'idea',
    title: 'Reading vs Scrolling',
    text: 'Compare 20 minutes of daily reading versus endless short-form scrolling across attention span, sleep quality, and long-term retention',
    duration: 'custom',
    customDurationSeconds: 45,
    aspect: '9:16',
  },
  {
    id: 'en-emotional',
    label: 'EN Story',
    language: 'en',
    category: 'emotional',
    mode: 'idea',
    title: 'Small Daily Steps',
    text: 'Why quiet daily consistency always outlasts loud bursts of motivation when life gets busy',
    duration: '30s',
    aspect: '9:16',
  },
  {
    id: 'en-script',
    label: 'EN Script (60s)',
    language: 'en',
    category: 'script',
    mode: 'script',
    title: 'Launch Your First Video',
    text: 'Step one, pick one specific problem your audience actually searches for every week. Step two, hook viewers in the first three seconds with a clear promise instead of a slow intro. Step three, show visual proof using clean numbers or before-and-after comparisons. Step four, keep every frame concise so nobody reads walls of text. Step five, end with one concrete action viewers can take right now.',
    duration: '60s',
    aspect: '9:16',
  },
  {
    id: 'bn-short',
    label: 'BN Short Idea',
    language: 'bn',
    category: 'short',
    mode: 'idea',
    title: 'দ্রুত পড়া মনে রাখার উপায়',
    text: 'পড়া দ্রুত মনে রাখার তিনটি কার্যকর বৈজ্ঞানিক কৌশল',
    duration: '30s',
    aspect: '9:16',
  },
  {
    id: 'bn-stat',
    label: 'BN Stats',
    language: 'bn',
    category: 'stat',
    mode: 'idea',
    title: 'ঘুম ও মনোযোগের বিজ্ঞান',
    text: 'নিয়মিত ৭-৮ ঘণ্টা ঘুমালে স্মৃতিশক্তি ৪০% বাড়ে, দুপুরে ২০ মিনিটের বিশ্রাম ক্লান্তি ৩৪% কমায় এবং প্রতিদিন একই সময়ে ঘুম থেকে উঠলে কাজের গতি দ্বিগুণ হয়',
    duration: '30s',
    aspect: '9:16',
  },
  {
    id: 'bn-compare',
    label: 'BN Compare',
    language: 'bn',
    category: 'compare',
    mode: 'idea',
    title: 'সকালের রুটিন বনাম রাত জাগা',
    text: 'সকালে কাজের রুটিন বনাম গভীর রাত জেগে কাজ করার মধ্যে মনোযোগ, স্বাস্থ্য এবং দীর্ঘমেয়াদী ফলাফলের তুলনা',
    duration: 'custom',
    customDurationSeconds: 45,
    aspect: '9:16',
  },
  {
    id: 'bn-emotional',
    label: 'BN Story',
    language: 'bn',
    category: 'emotional',
    mode: 'idea',
    title: 'ছোট অভ্যাসের শক্তি',
    text: 'একদিনের বড় অনুপ্রেরণার চেয়ে প্রতিদিনের ছোট ছোট ধারাবাহিক চেষ্টাই জীবনে বড় পরিবর্তন আনে',
    duration: '30s',
    aspect: '9:16',
  },
  {
    id: 'bn-script',
    label: 'BN Script (60s)',
    language: 'bn',
    category: 'script',
    mode: 'script',
    title: 'ইউটিউব চ্যানেল শুরুর ৫ ধাপ',
    text: 'প্রথম ধাপ, এমন একটি নির্দিষ্ট বিষয় বেছে নিন যা দর্শক নিয়মিত খুঁজছেন। দ্বিতীয় ধাপ, ভিডিওর প্রথম তিন সেকেন্ডে পরিষ্কার মূল ধারণা তুলে ধরুন। তৃতীয় ধাপ, শুধু কথার বদলে স্পষ্ট সংখ্যা ও উদাহরণ দিয়ে যুক্তি দেখান। চতুর্থ ধাপ, প্রতিটি দৃশ্য সহজ রাখুন যেন দর্শক দ্রুত বুঝতে পারেন। পঞ্চম ধাপ, ভিডিওর শেষে দর্শকের জন্য একটি সহজ পরবর্তী পদক্ষেপ দিন।',
    duration: '60s',
    aspect: '9:16',
  },
];

export function summarizeBenchmarkRows(
  rows: LiveBenchmarkRow[],
  qualityMode: 'fast' | 'best',
  model: string
): LiveBenchmarkRunSummary {
  const okRows = rows.filter((r) => r.ok);
  const failedRows = rows.filter((r) => !r.ok);
  let overloadedErrors = 0;
  let rateLimitErrors = 0;
  let otherErrors = 0;
  for (const r of failedRows) {
    if (r.errorClass === 'LlmOverloadedError') {
      overloadedErrors += 1;
    } else if (r.errorClass === 'LlmRateLimitError') {
      rateLimitErrors += 1;
    } else {
      otherErrors += 1;
    }
  }
  const avg = (nums: number[]) =>
    nums.length === 0 ? 0 : nums.reduce((a, b) => a + b, 0) / nums.length;

  return {
    ranAt: new Date().toISOString(),
    qualityMode,
    model,
    completedCount: rows.length,
    passedCount: okRows.length,
    overloadedErrors,
    rateLimitErrors,
    otherErrors,
    avgTimeSec: Number(avg(rows.map((r) => r.timeSec)).toFixed(1)),
    totalTokens: rows.reduce((a, r) => a + r.tokens, 0),
    avgInkPct: Number(avg(okRows.map((r) => r.avgInkPct)).toFixed(1)),
    avgTextOnlyPct: Number(avg(okRows.map((r) => r.textOnlyPct)).toFixed(1)),
    maxStaticRunSec:
      okRows.length > 0
        ? Number(Math.max(...okRows.map((r) => r.longestStaticSec)).toFixed(2))
        : 0,
    totalGuardIssues: rows.reduce((a, r) => a + r.guardIssues, 0),
    rows,
  };
}

export async function runLiveBenchmarkTopic(params: {
  topic: BenchmarkTopicSpec;
  resolution: VideoResolution;
  model?: string;
  signal: AbortSignal;
}): Promise<LiveBenchmarkRow> {
  const { runStudioEngine } = await import('@/services/engine');
  const { useAppStore } = await import('@/store/useAppStore');
  const { topic, resolution, model, signal } = params;
  const t0 = performance.now();

  try {
    const out = await runStudioEngine({
      title: topic.title,
      mode: topic.mode,
      promptText: topic.mode === 'idea' ? topic.text : '',
      scriptText: topic.mode === 'script' ? topic.text : '',
      aspect: topic.aspect,
      duration: topic.duration,
      customDurationSeconds: topic.customDurationSeconds,
      resolution,
      model,
      signal,
    });

    const elapsedSec = Number(((performance.now() - t0) / 1000).toFixed(1));
    const rep = useAppStore.getState().lastGenerationReport;
    const scenes = out.sceneDoc.scenes;
    const kinds = new Set(scenes.map((s) => s.kind || 'statement')).size;
    const textOnlyPct = computeTextOnlyPercent(scenes);

    let sumInk = 0;
    let maxStatic = 0;
    const headRatios: number[] = [];
    const bodyRatios: number[] = [];

    for (const s of scenes) {
      sumInk += measureInkCoverage(out.sceneDoc.meta, s);
      maxStatic = Math.max(maxStatic, measureLongestStaticRun(out.sceneDoc.meta, s));
      for (const l of s.layers) {
        if (l.type !== 'text' || !l.fontSize) continue;
        const role = classifyTextRole(l.id);
        const ratio = l.fontSize / REFERENCE_S;
        if (role === 'headline' || role === 'display' || role === 'title') {
          headRatios.push(ratio);
        } else if (role === 'body' || role === 'uiMock') {
          bodyRatios.push(ratio);
        }
      }
    }

    const avgInkPct = scenes.length
      ? Number(((sumInk / scenes.length) * 100).toFixed(1))
      : 0;
    const headPct = headRatios.length
      ? Number(((headRatios.reduce((a, b) => a + b, 0) / headRatios.length) * 100).toFixed(1))
      : 0;
    const bodyPct = bodyRatios.length
      ? Number(((bodyRatios.reduce((a, b) => a + b, 0) / bodyRatios.length) * 100).toFixed(1))
      : 0;
    const gc = rep?.contentGuardCounts;
    const guardIssues = gc
      ? gc.emptyFixed + gc.placeholderFixed + gc.languageFixed + gc.rewrittenShots + gc.dropped
      : 0;
    const requestedSec =
      rep?.requestedDurationSec ??
      (topic.duration === '15s'
        ? 15
        : topic.duration === '30s'
          ? 30
          : topic.duration === '60s'
            ? 60
            : topic.customDurationSeconds || 45);
    const actualSec = out.sceneDoc.meta.totalDuration;
    const lengthErrorPct = Number(
      (((actualSec - requestedSec) / Math.max(1, requestedSec)) * 100).toFixed(1)
    );
    const usedFallback = Boolean(rep?.fallbackUsed || rep?.usedFallback);
    const attempts =
      rep?.attemptsPerCall && rep.attemptsPerCall.length > 0
        ? rep.attemptsPerCall.reduce((a, b) => a + b, 0)
        : (rep?.calls ?? 0);

    return {
      id: topic.id,
      label: topic.label,
      language: topic.language,
      category: topic.category,
      ok: !usedFallback,
      timeSec: elapsedSec,
      modelUsed: out.modelUsed || rep?.modelUsed || model || '-',
      calls: rep?.calls ?? 0,
      attempts,
      tokens: rep?.totalTokens ?? 0,
      finishReason: rep?.finishReason ?? 'STOP',
      usedFallback,
      errorClass: rep?.errorClass,
      shots: scenes.length,
      kinds,
      lengthErrorPct,
      textOnlyPct,
      avgInkPct,
      headPct,
      bodyPct,
      longestStaticSec: Number(maxStatic.toFixed(2)),
      guardIssues,
      qualityFixes: (rep?.qualityFixes ?? 0) + (rep?.staticFixes ?? 0),
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    const elapsedSec = Number(((performance.now() - t0) / 1000).toFixed(1));
    const rep = useAppStore.getState().lastGenerationReport;
    const gc = rep?.contentGuardCounts;
    const guardIssues = gc
      ? gc.emptyFixed + gc.placeholderFixed + gc.languageFixed + gc.rewrittenShots + gc.dropped
      : 0;
    const msg = err instanceof Error ? err.message : String(err);
    const attempts =
      rep?.attemptsPerCall && rep.attemptsPerCall.length > 0
        ? rep.attemptsPerCall.reduce((a, b) => a + b, 0)
        : (rep?.calls ?? 0);

    return {
      id: topic.id,
      label: topic.label,
      language: topic.language,
      category: topic.category,
      ok: false,
      timeSec: elapsedSec,
      modelUsed: rep?.modelUsed || model || '-',
      calls: rep?.calls ?? 0,
      attempts,
      tokens: rep?.totalTokens ?? 0,
      finishReason: rep?.finishReason ?? 'ERROR',
      usedFallback: Boolean(rep?.fallbackUsed || rep?.usedFallback),
      errorClass: rep?.errorClass || (err instanceof Error ? err.name : 'Error'),
      shots: 0,
      kinds: 0,
      lengthErrorPct: 0,
      textOnlyPct: 0,
      avgInkPct: 0,
      headPct: 0,
      bodyPct: 0,
      longestStaticSec: 0,
      guardIssues,
      qualityFixes: (rep?.qualityFixes ?? 0) + (rep?.staticFixes ?? 0),
      error: rep?.errorClass ? `[${rep.errorClass}] ${msg}` : msg,
    };
  }
}

export function formatBenchmarkResultsText(summary: LiveBenchmarkRunSummary): string {
  const header = `JEXRA Benchmark (${summary.qualityMode.toUpperCase()}, model=${summary.model}, ${summary.passedCount}/${summary.completedCount} passed, overloaded=${summary.overloadedErrors}, rateLimit=${summary.rateLimitErrors}, other=${summary.otherErrors}, ${summary.totalTokens} tokens, avg ${summary.avgTimeSec}s)`;
  const cols =
    'Topic | OK | Time | Model | Calls | Att | Tokens | Finish | Fb | ErrCls | Shots | Kinds | LenErr% | TextOnly% | Ink% | Head/Body% | MaxStatic | Guard | Fixes | Error';
  const rows = summary.rows.map((r) =>
    [
      `${r.label} (${r.language})`,
      r.ok ? 'PASS' : 'FAIL',
      `${r.timeSec}s`,
      r.modelUsed,
      r.calls,
      r.attempts,
      r.tokens,
      r.finishReason,
      r.usedFallback ? 'yes' : 'no',
      r.errorClass || '-',
      r.shots,
      r.kinds,
      `${r.lengthErrorPct > 0 ? '+' : ''}${r.lengthErrorPct}%`,
      `${r.textOnlyPct}%`,
      `${r.avgInkPct}%`,
      `${r.headPct}/${r.bodyPct}`,
      `${r.longestStaticSec}s`,
      r.guardIssues,
      r.qualityFixes,
      r.error || '-',
    ].join(' | ')
  );
  return [header, cols, ...rows].join('\n');
}
