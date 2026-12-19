import type { DemoStory } from '../engine/demos/types';
import { compileSpec, type CompileReport } from '../spec/compile';
import { SpecError, type SpecIssue } from '../spec/issues';
import { normalizeSpec } from '../spec/normalize';
import { parseSpec, type ShortSpec } from '../spec/schema';
import { validateSpec } from '../spec/validate';
import type { ChatClient, ChatProgress } from '../../ai/types';
import { extractJson } from './extractJson';
import { chat, LlmError, type ChatMessage } from './openrouter';
import { buildMessages } from './prompt';

export const STORY_MAX_TOKENS = 12_000;

export type GenerateStage = 'generating' | 'repairing' | 'compiling' | 'done';

export interface GenerateInput {
  /** Multi-provider ChatClient (preferred). When omitted, falls back to legacy OpenRouter `key`. */
  client?: ChatClient;
  key?: string;
  model: string;
  idea: string;
  seconds: number;
  language: 'en' | 'bn';
  preferredSetId?: string;
  note?: string;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  /** Defaults to true for multi-provider client. */
  stream?: boolean;
  onProgress?: (stage: GenerateStage, attempt: number, detail?: string) => void;
  onLlmProgress?: (p: ChatProgress) => void;
}

export interface GenerateResult {
  spec: ShortSpec;
  rawJson: string;
  report: CompileReport;
  story: DemoStory;
  attempts: number;
  warnings: SpecIssue[];
}

function formatIssuesForRepair(issues: readonly SpecIssue[]): string {
  return issues
    .slice(0, 12)
    .map((iss, idx) => {
      const hint = iss.hint ? ` (${iss.hint})` : '';
      return `${idx + 1}. [${iss.code}] at "${iss.path}": ${iss.message}${hint}`;
    })
    .join('\n');
}

export async function generateShortSpec(input: GenerateInput): Promise<GenerateResult> {
  const maxAttempts = 3;
  const messages: ChatMessage[] = buildMessages({
    idea: input.idea,
    seconds: input.seconds,
    language: input.language,
    preferredSetId: input.preferredSetId,
    note: input.note,
  });

  let lastRaw = '';
  let lastIssues: SpecIssue[] = [];

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    input.onProgress?.(
      attempt === 1 ? 'generating' : 'repairing',
      attempt,
      attempt === 1 ? 'Asking model for ShortSpec JSON…' : `Repair attempt ${attempt - 1}/2…`
    );

    // Transport errors (timeout, abort, rate, network, etc.) are intentionally never caught here
    // so the repair loop only runs for bad model content, never multiplying timeouts.
    const { content } = input.client
      ? await input.client.chat({
          model: input.model,
          messages,
          stream: input.stream ?? true,
          maxTokens: STORY_MAX_TOKENS,
          signal: input.signal,
          fetchImpl: input.fetchImpl,
          onProgress: input.onLlmProgress,
        })
      : await chat({
          key: input.key ?? '',
          model: input.model,
          messages,
          maxTokens: STORY_MAX_TOKENS,
          signal: input.signal,
          fetchImpl: input.fetchImpl,
        });
    lastRaw = content;

    const extracted = extractJson(content);
    if (!extracted.ok) {
      lastIssues = [
        {
          code: 'JSON_EXTRACT',
          severity: 'error',
          path: '(root)',
          message: extracted.error,
        },
      ];
      if (attempt < maxAttempts) {
        messages.push({ role: 'assistant', content });
        messages.push({
          role: 'user',
          content: `Your output was not valid JSON (${extracted.error}). Return ONLY a single valid ShortSpec JSON object.`,
        });
        continue;
      }
      throw new LlmError('parse', extracted.error);
    }

    const parsed = parseSpec(extracted.value);
    if (!parsed.ok) {
      lastIssues = parsed.issues;
      if (attempt < maxAttempts) {
        messages.push({ role: 'assistant', content });
        messages.push({
          role: 'user',
          content: `Fix these schema errors and return ONLY the corrected ShortSpec JSON object:\n${formatIssuesForRepair(parsed.issues)}`,
        });
        continue;
      }
      throw new SpecError(parsed.issues);
    }

    const { spec } = normalizeSpec(parsed.spec);
    const valIssues = validateSpec(spec);
    const errors = valIssues.filter((i) => i.severity === 'error');
    if (errors.length > 0) {
      lastIssues = errors;
      if (attempt < maxAttempts) {
        messages.push({ role: 'assistant', content });
        messages.push({
          role: 'user',
          content: `Fix these validation errors and return ONLY the corrected ShortSpec JSON object:\n${formatIssuesForRepair(errors)}`,
        });
        continue;
      }
      throw new SpecError(errors);
    }

    input.onProgress?.('compiling', attempt, 'Compiling storyboard & checking camera…');
    try {
      const { story, report } = compileSpec(spec);
      input.onProgress?.('done', attempt, 'Ready!');
      return {
        spec,
        rawJson: JSON.stringify(spec, null, 2),
        report,
        story,
        attempts: attempt,
        warnings: report.warnings,
      };
    } catch (err) {
      if (err instanceof SpecError) {
        lastIssues = err.issues;
        if (attempt < maxAttempts) {
          messages.push({ role: 'assistant', content });
          messages.push({
            role: 'user',
            content: `Fix these compile errors and return ONLY the corrected ShortSpec JSON object:\n${formatIssuesForRepair(err.issues)}`,
          });
          continue;
        }
      }
      throw err;
    }
  }

  if (lastIssues.length > 0) {
    throw new SpecError(lastIssues);
  }
  throw new LlmError('parse', lastRaw ? 'Failed to produce a valid ShortSpec.' : 'Empty model output.');
}
