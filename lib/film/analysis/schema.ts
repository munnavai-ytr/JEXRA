// Lenient Zod v4 schema for validating raw LLM script-analysis JSON responses.
import { z } from 'zod';

const LlmCharacterSchema = z.object({
  id: z.string().optional(),
  name: z.string().min(1),
  role: z.string().optional(),
  summary: z.string().optional(),
  ageHint: z.string().optional(),
  suggestedLook: z.string().optional(),
  lookId: z.string().optional(),
});

const LlmExtraSchema = z.object({
  label: z.string().min(1),
  count: z.union([z.number(), z.string()]).optional(),
  hint: z.string().optional(),
});

const LlmSceneSchema = z.object({
  id: z.string().optional(),
  title: z.string().optional(),
  sentenceIds: z.array(z.string()).optional(),
  setId: z.string().optional(),
  hour: z.string().optional(),
  characterIds: z.array(z.string()).optional(),
  extras: z.array(LlmExtraSchema).optional(),
  mood: z.string().optional(),
});

const LlmSentenceTagSchema = z.object({
  sentenceId: z.string(),
  speakerId: z.string().optional().nullable(),
  characterIds: z.array(z.string()).optional(),
});

export const LlmAnalysisSchema = z.object({
  logline: z.string().optional(),
  characters: z.array(LlmCharacterSchema).optional(),
  scenes: z.array(LlmSceneSchema).optional(),
  sentenceTags: z.array(LlmSentenceTagSchema).optional(),
});

export type LlmAnalysisRaw = z.infer<typeof LlmAnalysisSchema>;

export interface ParseAnalysisResult {
  ok: true;
  data: LlmAnalysisRaw;
}

export interface ParseAnalysisFailure {
  ok: false;
  error: string;
}

function extractJsonObject(raw: string): string | null {
  const trimmed = raw
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    return trimmed;
  }

  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1);
  }
  return null;
}

/**
 * Parses raw LLM text into a lenient LlmAnalysisRaw object.
 * Strips `<think>` blocks and markdown code fences before parsing.
 */
export function parseLlmAnalysis(rawText: string): ParseAnalysisResult | ParseAnalysisFailure {
  const candidate = extractJsonObject(rawText);
  if (!candidate) {
    return { ok: false, error: 'Model response did not contain a JSON object.' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(candidate);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Invalid JSON syntax';
    return { ok: false, error: `Invalid JSON: ${msg}` };
  }

  const result = LlmAnalysisSchema.safeParse(parsed);
  if (!result.success) {
    const issue = result.error.issues[0];
    const where = issue?.path?.length ? `${issue.path.join('.')}: ` : '';
    return { ok: false, error: `${where}${issue?.message ?? 'Schema mismatch'}` };
  }

  return { ok: true, data: result.data };
}
