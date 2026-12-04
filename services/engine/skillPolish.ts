import { loadEncryptedApiKey } from '@/lib/cryptoVault';
import { detectLanguageByUnicode } from '@/lib/engine/analysis';
import { buildPolishPrompts, validatePolishedOutput } from '@/lib/engine/polishGuards';
import { LlmProvider } from '@/lib/llm/provider';
import { SKILL_LIMITS } from '@/lib/skills';
import { GeminiModel, KeyType, SkillCategory, SkillPlatform } from '@/lib/types';
import { filterModelsByKeyType, isLiteModelId, normalizeModelId } from '@/services/gemini';
import {
  executeStreamTextCall,
  GeminiStreamTransport,
  GlobalDeadline,
  ReportAccumulator,
} from './reliableGemini';

export interface PolishWithSkillParams {
  sourceText: string;
  skill: {
    id: string;
    name: string;
    polishingPrompt: string;
    category?: SkillCategory;
    targetPlatform?: SkillPlatform;
  };
  model?: string;
  availableModels?: GeminiModel[];
  keyType?: KeyType;
  signal?: AbortSignal;
  report?: ReportAccumulator;
  deadline?: GlobalDeadline;
  provider?: LlmProvider;
  transport?: GeminiStreamTransport;
  onChunk?: (textSoFar: string) => void;
}

export interface PolishWithSkillResult {
  applied: boolean;
  text: string;
  originalText: string;
  polishedText: string;
  modelUsed?: string;
  fallbackReason?: string;
}

export function pickFastPolishModel(params: {
  requestedModel?: string;
  availableModels?: GeminiModel[];
  keyType?: KeyType;
}): string | undefined {
  const eligible = filterModelsByKeyType(
    params.availableModels ?? [],
    params.keyType ?? 'free'
  );
  if (eligible.length > 0) {
    const lite = eligible.find((m) => isLiteModelId(m.id));
    if (lite) return lite.id;
    const requestedClean = params.requestedModel
      ? normalizeModelId(params.requestedModel)
      : '';
    if (requestedClean && eligible.some((m) => m.id === requestedClean)) {
      return requestedClean;
    }
    const flash = eligible.find((m) => /flash/i.test(m.id));
    if (flash) return flash.id;
    return eligible[0].id;
  }
  return params.requestedModel ? normalizeModelId(params.requestedModel) : undefined;
}

function clampTokens(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(val)));
}

export async function polishTextWithSkill(
  params: PolishWithSkillParams
): Promise<PolishWithSkillResult> {
  const originalText = (params.sourceText || '').trim();
  if (!originalText) {
    return {
      applied: false,
      text: params.sourceText,
      originalText: params.sourceText,
      polishedText: params.sourceText,
      fallbackReason: 'No text to polish.',
    };
  }

  const fastModel = pickFastPolishModel({
    requestedModel: params.model,
    availableModels: params.availableModels,
    keyType: params.keyType,
  });

  const language = detectLanguageByUnicode(originalText);
  const words = originalText.split(/\s+/).filter(Boolean).length;
  const maxOutputTokens = clampTokens(words * 3.2 + 260, 360, 1400);

  const { systemInstruction, prompt } = buildPolishPrompts({
    sourceText: originalText,
    polishingPrompt: params.skill.polishingPrompt,
    language,
    category: params.skill.category,
    targetPlatform: params.skill.targetPlatform,
  });

  try {
    const { res, startAbsMs } = await executeStreamTextCall({
      label: 'skill_polish',
      prompt,
      systemInstruction,
      model: fastModel,
      maxOutputTokens,
      temperature: 0.45,
      responseMimeType: 'text/plain',
      signal: params.signal,
      suppressToast: true,
      deadline: params.deadline,
      report: params.report,
      onChunk: params.onChunk,
      provider: params.provider,
      transport: params.transport,
      idleTimeoutMs: 12_000,
      callTimeoutMs: 20_000,
    });

    params.report?.recordCall(res, 'skill_polish', startAbsMs);

    const validated = validatePolishedOutput(originalText, res.text);
    if (!validated.ok) {
      params.report?.addWarning(
        `Skill polish rejected (${validated.reason}); kept original text.`
      );
      return {
        applied: false,
        text: originalText,
        originalText,
        polishedText: originalText,
        modelUsed: res.modelUsed,
        fallbackReason: validated.reason,
      };
    }

    return {
      applied: true,
      text: validated.text,
      originalText,
      polishedText: validated.text,
      modelUsed: res.modelUsed,
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    const reason = err instanceof Error ? err.message : 'Skill polish failed.';
    params.report?.addWarning(`Skill polish skipped (${reason}); kept original text.`);
    return {
      applied: false,
      text: originalText,
      originalText,
      polishedText: originalText,
      fallbackReason: reason,
    };
  }
}

export async function draftPolishingPromptWithAi(params: {
  userGoal: string;
  category: SkillCategory;
  targetPlatform: SkillPlatform;
  model?: string;
  availableModels?: GeminiModel[];
  keyType?: KeyType;
  signal?: AbortSignal;
}): Promise<string> {
  const apiKey = (await loadEncryptedApiKey())?.trim();
  if (!apiKey) {
    throw new Error('Add your Gemini API key in Settings to use Write with AI.');
  }

  const goal = (params.userGoal || '').trim();
  if (!goal) {
    throw new Error('Describe the tone or style you want first.');
  }

  const goalLanguage = detectLanguageByUnicode(goal);
  const langInstruction =
    goalLanguage === 'bn'
      ? 'Write the polishing prompt in clear, natural Bengali (বাংলা).'
      : goalLanguage === 'hi'
        ? 'Write the polishing prompt in clear, natural Hindi (हिन्दी).'
        : goalLanguage === 'ar'
          ? 'Write the polishing prompt in clear, natural Arabic (العربية).'
          : 'Write the polishing prompt in clear, plain English.';

  const systemInstruction = [
    'You write concise, effective plain-text "polishing prompt" instructions for a creator video studio.',
    'A polishing prompt tells an editor how to rewrite a raw idea or script into a stronger spoken narration/story before visuals are planned.',
    langInstruction,
    'Output ONLY the polishing prompt text itself (under 900 characters, 3 to 6 crisp instructions covering hook, tone, pacing, clarity, and keeping all facts).',
    'Never output JSON, markdown code fences, HTML, or explanatory chat.',
  ].join('\n');

  const prompt = `Category: ${params.category}
Target Platform: ${params.targetPlatform}
Creator goal: ${goal}

Write the polishing prompt:`;

  const fastModel = pickFastPolishModel({
    requestedModel: params.model,
    availableModels: params.availableModels,
    keyType: params.keyType,
  });

  const { res } = await executeStreamTextCall({
    label: 'skill_prompt_draft',
    prompt,
    systemInstruction,
    model: fastModel,
    maxOutputTokens: 700,
    temperature: 0.5,
    responseMimeType: 'text/plain',
    signal: params.signal,
    suppressToast: true,
    idleTimeoutMs: 12_000,
    callTimeoutMs: 22_000,
  });

  const cleaned = res.text
    .replace(/^```[\w]*\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim()
    .slice(0, SKILL_LIMITS.polishingPromptMax);

  if (!cleaned) {
    throw new Error('Gemini returned an empty prompt. Please try again.');
  }

  return cleaned;
}
