import type { VideoSpec } from '@/lib/engine';
import type { VideoPlan } from '@/lib/engine/plan';
import type { StoredBuildMeta } from '@/lib/newProject/projectVideo';
import { changeKindLabel, type ChangeLogEntry, type ChangeLogKind } from './changeLog';

export interface UserReportScene {
  index: number;
  title: string;
  durationSec: number;
  edited: boolean;
}

export interface UserReportChange {
  id: string;
  atIso: string;
  kind: ChangeLogKind;
  kindLabel: string;
  title: string;
  request: string;
  sceneIndex?: number;
}

export interface UserReportTechnical {
  model: string | null;
  callsUsed: number;
  maxCalls: number;
  promptVersion: string | null;
  builtAt: string | null;
  fallbackCount: number;
  fixesCount: number;
  warningsCount: number;
  fixed: string[];
  warnings: string[];
  lintWarnings: string[];
}

export interface UserReport {
  video: {
    title: string;
    durationSec: number;
    sceneCount: number;
    voiceLabel: string;
    captionsLabel: string;
  };
  scenes: UserReportScene[];
  changes: UserReportChange[];
  usage: {
    changeCount: number;
    wordCount: number;
    hasVoice: boolean;
    summaryLine: string;
  };
  technical?: UserReportTechnical;
}

function resolveVoiceLabel(plan: VideoPlan, voiceName?: string): string {
  if (plan.needs.voice === 'tts') {
    return voiceName ? `AI voice (${voiceName})` : 'AI voice';
  }
  if (plan.needs.voice === 'user') {
    return 'Your voice';
  }
  return 'No voice';
}

export function buildUserReport(
  plan: VideoPlan,
  spec: VideoSpec,
  buildMeta: StoredBuildMeta | undefined,
  changeLog: readonly ChangeLogEntry[] | undefined,
  opts: { voiceName?: string; includeTechnical?: boolean } = {}
): UserReport {
  const editedSceneIndices = new Set<number>();
  for (const entry of changeLog ?? []) {
    if (entry.range?.sceneIndex !== undefined) {
      editedSceneIndices.add(entry.range.sceneIndex);
    }
  }

  const totalDur =
    Math.round(spec.scenes.reduce((sum, s) => sum + s.dur, 0) * 10) / 10;
  const wordCount = spec.captions.words?.length ?? 0;

  const scenes: UserReportScene[] = plan.beats.map((beat, idx) => ({
    index: idx,
    title: beat.title,
    durationSec: Math.round((spec.scenes[idx]?.dur ?? beat.seconds) * 10) / 10,
    edited: editedSceneIndices.has(idx),
  }));

  const changes: UserReportChange[] = [...(changeLog ?? [])]
    .reverse()
    .map((entry) => ({
      id: entry.id,
      atIso: entry.atIso,
      kind: entry.kind,
      kindLabel: changeKindLabel(entry.kind),
      title: entry.title,
      request: entry.request,
      ...(entry.range?.sceneIndex !== undefined
        ? { sceneIndex: entry.range.sceneIndex }
        : {}),
    }));

  const report: UserReport = {
    video: {
      title: plan.title,
      durationSec: totalDur,
      sceneCount: scenes.length,
      voiceLabel: resolveVoiceLabel(plan, opts.voiceName),
      captionsLabel:
        spec.captions.mode === 'words'
          ? wordCount > 0
            ? `On (${wordCount} word${wordCount === 1 ? '' : 's'})`
            : 'On'
          : 'Off',
    },
    scenes,
    changes,
    usage: {
      changeCount: changes.length,
      wordCount,
      hasVoice: Boolean(spec.audio.voice),
      summaryLine:
        changes.length > 0
          ? `${scenes.length} scene${scenes.length === 1 ? '' : 's'} · ${changes.length} saved edit${changes.length === 1 ? '' : 's'}`
          : `${scenes.length} scene${scenes.length === 1 ? '' : 's'} · original build`,
    },
  };

  if (opts.includeTechnical && buildMeta) {
    report.technical = {
      model: buildMeta.model ?? null,
      callsUsed: buildMeta.callsUsed,
      maxCalls: buildMeta.maxCalls,
      promptVersion:
        buildMeta.promptVersion !== undefined && buildMeta.promptVersion !== null
          ? `v${buildMeta.promptVersion}`
          : null,
      builtAt: buildMeta.builtAt ?? null,
      fallbackCount: buildMeta.fallbackBeatIds.length,
      fixesCount: buildMeta.fixed.length,
      warningsCount: buildMeta.warnings.length + buildMeta.lintWarnings.length,
      fixed: [...buildMeta.fixed],
      warnings: [...buildMeta.warnings],
      lintWarnings: buildMeta.lintWarnings.map((issue) =>
        typeof issue === 'string' ? issue : `[${issue.code}] ${issue.message}`
      ),
    };
  }

  return report;
}
