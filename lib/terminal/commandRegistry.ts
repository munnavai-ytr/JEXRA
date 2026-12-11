import type { GenerationCheckpoint, GenerationStageId } from '@/lib/codeVideo/checkpoint';
import { PIPELINE_STAGE_ORDER } from '@/lib/codeVideo/checkpoint';
import { runSyncCheck, SYNC_TOLERANCE_SEC, type VoiceTimeline } from '@/lib/sync/voiceTimeline';

export const MAX_COMMAND_INPUT_LENGTH = 512;
export const MAX_COMMAND_ARGS = 16;
export const MAX_OUTPUT_LINES = 80;
export const MAX_TERMINAL_LOG_ENTRIES = 240;
export const MAX_COMMAND_HISTORY = 50;

export type TerminalLogLevel = 'info' | 'success' | 'warn' | 'error' | 'tool';

export interface TerminalLogEntry {
  id: string;
  timestamp: string;
  elapsedSec?: number;
  level: TerminalLogLevel;
  source: string;
  message: string;
}

export interface TerminalOutputLine {
  level: TerminalLogLevel;
  text: string;
}

export interface TerminalSceneSpan {
  id?: string;
  label?: string;
  start: number;
  end: number;
}

export interface TerminalCommandContext {
  timeline?: VoiceTimeline | null;
  scenes?: TerminalSceneSpan[];
  checkpoint?: GenerationCheckpoint | null;
  progress?: {
    stage?: string;
    stageLabel?: string;
    message?: string;
    percent?: number;
    modelUsed?: string;
    elapsedSec?: number;
  };
  models?: {
    activeModel?: string;
    backupModels?: string[];
    availableCount?: number;
    ttsModelCount?: number;
  };
  logs?: TerminalLogEntry[];
  voiceDurationSec?: number;
  toleranceSec?: number;
}

export interface TerminalCommandResult {
  ok: boolean;
  command: string;
  code?:
    | 'EMPTY'
    | 'INPUT_TOO_LONG'
    | 'TOO_MANY_ARGS'
    | 'UNKNOWN_COMMAND'
    | 'INVALID_ARGS'
    | 'EXECUTION_ERROR';
  action?: 'clear';
  truncated?: boolean;
  lines: TerminalOutputLine[];
}

export interface TerminalCommandDefinition {
  name: string;
  usage: string;
  description: string;
  run: (args: string[], ctx: TerminalCommandContext) => Omit<TerminalCommandResult, 'command'>;
}

export function tokenizeCommandInput(raw: string): string[] {
  const tokens: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  let escaping = false;

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (escaping) {
      current += ch;
      escaping = false;
      continue;
    }
    if (ch === '\\') {
      escaping = true;
      continue;
    }
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (current.length > 0) {
        tokens.push(current);
        current = '';
      }
      continue;
    }
    current += ch;
  }

  if (current.length > 0) {
    tokens.push(current);
  }
  return tokens;
}

function clampOutputLines(
  lines: TerminalOutputLine[],
  maxLines = MAX_OUTPUT_LINES
): { lines: TerminalOutputLine[]; truncated: boolean } {
  if (lines.length <= maxLines) {
    return { lines, truncated: false };
  }
  const omitted = lines.length - (maxLines - 1);
  return {
    lines: [
      ...lines.slice(0, maxLines - 1),
      {
        level: 'warn',
        text: `Output truncated (${omitted} more line${omitted === 1 ? '' : 's'} omitted; limit ${maxLines}).`,
      },
    ],
    truncated: true,
  };
}

function resolveScenesForCheck(ctx: TerminalCommandContext): TerminalSceneSpan[] {
  if (ctx.scenes && ctx.scenes.length > 0) {
    return ctx.scenes;
  }
  const plannedScenes = ctx.checkpoint?.stages?.plan?.output?.creativePlan?.scenes;
  if (Array.isArray(plannedScenes) && plannedScenes.length > 0) {
    return plannedScenes.map((s) => ({
      id: s.id,
      label: s.label,
      start: s.start,
      end: s.end,
    }));
  }
  return [];
}

function resolveTimelineForCheck(ctx: TerminalCommandContext): VoiceTimeline | null {
  if (ctx.timeline) return ctx.timeline;
  const cpTimeline = ctx.checkpoint?.stages?.understand?.output?.timeline;
  if (cpTimeline) return cpTimeline;
  const planTimeline = ctx.checkpoint?.stages?.plan?.output?.creativePlan?.timeline;
  if (planTimeline) return planTimeline;
  return null;
}

const REGISTRY_LIST: TerminalCommandDefinition[] = [
  {
    name: 'help',
    usage: 'help [command]',
    description: 'List available browser diagnostic commands or inspect one command.',
    run: (args) => {
      if (args.length > 0) {
        const target = args[0].toLowerCase();
        const found = COMMAND_REGISTRY_MAP.get(target);
        if (!found) {
          return {
            ok: false,
            code: 'UNKNOWN_COMMAND',
            lines: [
              {
                level: 'error',
                text: `Unknown command "${target}". Run "help" to see registered commands.`,
              },
            ],
          };
        }
        return {
          ok: true,
          lines: [
            { level: 'tool', text: `${found.name} — ${found.description}` },
            { level: 'info', text: `Usage: ${found.usage}` },
          ],
        };
      }
      const lines: TerminalOutputLine[] = [
        { level: 'tool', text: 'Available Tool Terminal commands:' },
        ...REGISTRY_LIST.map((cmd) => ({
          level: 'info' as const,
          text: `  ${cmd.usage.padEnd(18, ' ')} ${cmd.description}`,
        })),
      ];
      return { ok: true, lines };
    },
  },
  {
    name: 'clear',
    usage: 'clear',
    description: 'Clear terminal output history.',
    run: () => ({
      ok: true,
      action: 'clear',
      lines: [],
    }),
  },
  {
    name: 'status',
    usage: 'status',
    description: 'Show active generation stage, progress percent, and model.',
    run: (_args, ctx) => {
      const p = ctx.progress;
      const cp = ctx.checkpoint;
      const completed = cp
        ? PIPELINE_STAGE_ORDER.filter((id) => cp.stages[id].status === 'COMPLETED')
        : [];
      const lines: TerminalOutputLine[] = [
        {
          level: 'tool',
          text: `Stage: ${p?.stage || cp?.currentStage || 'idle'}${p?.stageLabel ? ` (${p.stageLabel})` : ''}`,
        },
        {
          level: 'info',
          text: `Progress: ${Math.round(p?.percent ?? cp?.lastPercent ?? 0)}%${typeof p?.elapsedSec === 'number' ? ` · ${p.elapsedSec}s elapsed` : ''}`,
        },
        {
          level: 'info',
          text: `Model: ${p?.modelUsed || ctx.models?.activeModel || cp?.modelUsed || 'unset'}`,
        },
        {
          level: 'info',
          text: `Completed stages: ${completed.length > 0 ? completed.join(', ') : 'none'}`,
        },
      ];
      if (p?.message) {
        lines.push({ level: 'info', text: `Status: ${p.message}` });
      }
      return { ok: true, lines };
    },
  },
  {
    name: 'timeline',
    usage: 'timeline [index]',
    description: 'Inspect active VoiceTimeline sentences and pause intervals.',
    run: (args, ctx) => {
      const tl = resolveTimelineForCheck(ctx);
      if (!tl) {
        return {
          ok: true,
          lines: [{ level: 'warn', text: 'No VoiceTimeline is attached yet.' }],
        };
      }
      if (args.length > 0) {
        const idx = Number(args[0]);
        if (!Number.isInteger(idx) || idx < 0 || idx >= tl.sentences.length) {
          return {
            ok: false,
            code: 'INVALID_ARGS',
            lines: [
              {
                level: 'error',
                text: `Sentence index must be between 0 and ${Math.max(0, tl.sentences.length - 1)}.`,
              },
            ],
          };
        }
        const s = tl.sentences[idx];
        return {
          ok: true,
          lines: [
            {
              level: 'tool',
              text: `[#${s.index}] ${s.start.toFixed(2)}s -> ${s.end.toFixed(2)}s (${s.confidence})`,
            },
            { level: 'info', text: s.text },
            {
              level: 'info',
              text: `Words: ${s.words?.length ?? 0}`,
            },
          ],
        };
      }

      const lines: TerminalOutputLine[] = [
        {
          level: 'tool',
          text: `VoiceTimeline v${tl.schemaVersion} · source=${tl.source} · duration=${tl.duration.toFixed(2)}s`,
        },
        {
          level: 'info',
          text: `Sentences: ${tl.sentences.length} · Pauses: ${tl.pauses.length}`,
        },
      ];
      for (const s of tl.sentences) {
        lines.push({
          level: 'info',
          text: `  [${s.index}] ${s.start.toFixed(2)}-${s.end.toFixed(2)}s (${s.confidence}): ${s.text}`,
        });
      }
      return { ok: true, lines };
    },
  },
  {
    name: 'sync-check',
    usage: 'sync-check',
    description: 'Verify scene boundaries against VoiceTimeline (150ms drift limit).',
    run: (_args, ctx) => {
      const tl = resolveTimelineForCheck(ctx);
      if (!tl) {
        return {
          ok: true,
          lines: [
            {
              level: 'warn',
              text: 'No VoiceTimeline available yet to run sync-check.',
            },
          ],
        };
      }
      const scenes = resolveScenesForCheck(ctx);
      if (scenes.length === 0) {
        return {
          ok: true,
          lines: [
            {
              level: 'warn',
              text: `Timeline ready (${tl.duration.toFixed(2)}s, ${tl.sentences.length} sentences); awaiting planned scenes.`,
            },
          ],
        };
      }

      const res = runSyncCheck({
        timeline: tl,
        scenes,
        voiceDurationSec: ctx.voiceDurationSec,
        toleranceSec: ctx.toleranceSec ?? SYNC_TOLERANCE_SEC,
      });

      const lines: TerminalOutputLine[] = [
        { level: res.pass ? 'success' : 'error', text: res.summary },
        {
          level: 'info',
          text: `Timeline: ${res.timelineDurationSec.toFixed(2)}s · Scenes: ${res.totalSceneDurationSec.toFixed(2)}s · Max drift: ${Math.round(res.maxBoundaryDriftSec * 1000)}ms`,
        },
      ];
      for (const sc of res.sceneDrifts) {
        lines.push({
          level: sc.withinTolerance ? 'info' : 'warn',
          text: `  ${sc.sceneId} [${sc.start.toFixed(2)}..${sc.end.toFixed(2)}s] drift=${Math.round(sc.maxDriftSec * 1000)}ms ${sc.withinTolerance ? 'OK' : 'DRIFT'}`,
        });
      }
      for (const v of res.violations) {
        lines.push({ level: 'error', text: `  Violation: ${v}` });
      }
      return { ok: true, lines };
    },
  },
  {
    name: 'checkpoint',
    usage: 'checkpoint',
    description: 'Inspect saved generation checkpoint stages and resume status.',
    run: (_args, ctx) => {
      const cp = ctx.checkpoint;
      if (!cp) {
        return {
          ok: true,
          lines: [{ level: 'info', text: 'No active generation checkpoint recorded.' }],
        };
      }
      const lines: TerminalOutputLine[] = [
        {
          level: 'tool',
          text: `Checkpoint ${cp.jobId} · status=${cp.status} · lastPercent=${cp.lastPercent}%`,
        },
        {
          level: 'info',
          text: `Current stage: ${cp.currentStage ?? 'none'} · model=${cp.modelUsed ?? 'unset'} · retries=${cp.retryCount}`,
        },
      ];
      for (const stageId of PIPELINE_STAGE_ORDER as readonly GenerationStageId[]) {
        const st = cp.stages[stageId];
        lines.push({
          level:
            st.status === 'COMPLETED'
              ? 'success'
              : st.status === 'FAILED'
                ? 'error'
                : 'info',
          text: `  ${stageId.padEnd(11, ' ')} ${st.status} (attempts=${st.attempts})`,
        });
      }
      if (cp.lastError?.message) {
        lines.push({ level: 'warn', text: `Last error: ${cp.lastError.message}` });
      }
      return { ok: true, lines };
    },
  },
  {
    name: 'models',
    usage: 'models',
    description: 'Show primary Gemini model, backup chain, and TTS pool count.',
    run: (_args, ctx) => {
      const m = ctx.models;
      const backups = m?.backupModels ?? [];
      return {
        ok: true,
        lines: [
          { level: 'tool', text: `Active model: ${m?.activeModel || ctx.progress?.modelUsed || 'unset'}` },
          {
            level: 'info',
            text: `Backup chain (${backups.length}): ${backups.length > 0 ? backups.join(' -> ') : 'none'}`,
          },
          {
            level: 'info',
            text: `Available models: ${m?.availableCount ?? 0} · TTS models: ${m?.ttsModelCount ?? 0}`,
          },
        ],
      };
    },
  },
  {
    name: 'logs',
    usage: 'logs [filter]',
    description: 'Print recent live progress log entries filtered by keyword or level.',
    run: (args, ctx) => {
      const logs = ctx.logs ?? [];
      const needle = args.join(' ').trim().toLowerCase();
      const filtered = needle
        ? logs.filter(
            (e) =>
              e.level.toLowerCase().includes(needle) ||
              e.source.toLowerCase().includes(needle) ||
              e.message.toLowerCase().includes(needle)
          )
        : logs;
      if (filtered.length === 0) {
        return {
          ok: true,
          lines: [
            {
              level: 'info',
              text: needle ? `No log entries match "${needle}".` : 'No log entries recorded yet.',
            },
          ],
        };
      }
      const tail = filtered.slice(-(MAX_OUTPUT_LINES - 2));
      return {
        ok: true,
        lines: [
          {
            level: 'tool',
            text: `Showing ${tail.length} of ${filtered.length} matching log entries:`,
          },
          ...tail.map((e) => ({
            level: e.level,
            text: `[${e.timestamp}] [${e.source}] ${e.message}`,
          })),
        ],
      };
    },
  },
];

export const COMMAND_REGISTRY_MAP: ReadonlyMap<string, TerminalCommandDefinition> = new Map(
  REGISTRY_LIST.map((def) => [def.name, def])
);

export function getRegisteredCommands(): readonly TerminalCommandDefinition[] {
  return REGISTRY_LIST;
}

export function executeTerminalCommand(
  rawInput: string,
  ctx: TerminalCommandContext = {}
): TerminalCommandResult {
  const input = typeof rawInput === 'string' ? rawInput.trim() : '';
  if (!input) {
    return {
      ok: false,
      command: '',
      code: 'EMPTY',
      lines: [],
    };
  }

  if (input.length > MAX_COMMAND_INPUT_LENGTH) {
    return {
      ok: false,
      command: input.slice(0, 32),
      code: 'INPUT_TOO_LONG',
      lines: [
        {
          level: 'error',
          text: `Command exceeds maximum input length (${MAX_COMMAND_INPUT_LENGTH} characters).`,
        },
      ],
    };
  }

  const tokens = tokenizeCommandInput(input);
  if (tokens.length === 0) {
    return {
      ok: false,
      command: '',
      code: 'EMPTY',
      lines: [],
    };
  }

  const commandName = tokens[0].toLowerCase();
  const args = tokens.slice(1);

  if (args.length > MAX_COMMAND_ARGS) {
    return {
      ok: false,
      command: commandName,
      code: 'TOO_MANY_ARGS',
      lines: [
        {
          level: 'error',
          text: `Too many arguments (${args.length}). Maximum allowed is ${MAX_COMMAND_ARGS}.`,
        },
      ],
    };
  }

  const def = COMMAND_REGISTRY_MAP.get(commandName);
  if (!def) {
    return {
      ok: false,
      command: commandName,
      code: 'UNKNOWN_COMMAND',
      lines: [
        {
          level: 'error',
          text: `Unknown command "${commandName}". Type "help" for available commands.`,
        },
      ],
    };
  }

  try {
    const rawResult = def.run(args, ctx);
    const bounded = clampOutputLines(rawResult.lines);
    return {
      ...rawResult,
      command: commandName,
      lines: bounded.lines,
      ...(bounded.truncated ? { truncated: true } : {}),
    };
  } catch (err) {
    return {
      ok: false,
      command: commandName,
      code: 'EXECUTION_ERROR',
      lines: [
        {
          level: 'error',
          text: `Command "${commandName}" failed: ${err instanceof Error ? err.message : 'Unexpected error.'}`,
        },
      ],
    };
  }
}
