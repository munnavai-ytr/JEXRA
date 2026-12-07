import { detectLanguageByUnicode } from '@/lib/engine/analysis';
import {
  buildSkillApplyPrompts,
  buildSkillSelectPrompts,
  canFitWholeSkillInBudget,
  computeSkillTokenBudget,
  enforceSectionTokenBudget,
  parseSelectedSectionIds,
  validateAndSanitizeSkillBrief,
} from '@/lib/engine/skillDirectorGuards';
import { scoreOutlineSectionsLocally } from '@/lib/skillChunker';
import { loadSkillSections } from '@/lib/cryptoVault';
import { LlmProvider, LlmStatusEvent } from '@/lib/llm/provider';
import {
  GeminiModel,
  ProjectMode,
  SkillBrief,
  SkillRecord,
  SkillSectionRecord,
} from '@/lib/types';
import {
  executeStreamTextCall,
  GeminiStreamTransport,
  GlobalDeadline,
  ReportAccumulator,
  resolveProvider,
} from './reliableGemini';

export interface SkillDirectorResult {
  applied: boolean;
  originalText: string;
  polishedText: string;
  skillBrief: SkillBrief | null;
  usedSelectionCall: boolean;
  fallbackReason?: string;
}

export type SkillSectionsLoader = (
  skillId: string,
  sectionIds?: string[]
) => Promise<SkillSectionRecord[]>;

export async function runSkillDirector(params: {
  sourceText: string;
  mode: ProjectMode;
  skill: SkillRecord;
  model?: string;
  availableModels?: GeminiModel[];
  lowEndMode?: boolean;
  loadSections?: SkillSectionsLoader;
  signal?: AbortSignal;
  deadline?: GlobalDeadline;
  report?: ReportAccumulator;
  provider?: LlmProvider;
  transport?: GeminiStreamTransport;
  candidateCount?: number;
  onStatus?: (message: string, percent: number) => void;
  onLlmStatus?: (event: LlmStatusEvent) => void;
}): Promise<SkillDirectorResult> {
  const originalText = (params.sourceText || '').trim();
  const { skill } = params;

  if (!originalText || !skill.outline || skill.outline.length === 0) {
    return {
      applied: false,
      originalText,
      polishedText: originalText,
      skillBrief: null,
      usedSelectionCall: false,
    };
  }

  const provider = resolveProvider(params.provider, params.transport);
  const resolvedModel = await provider.resolveModel(params.model);
  const budgetTokens = computeSkillTokenBudget({
    modelId: resolvedModel,
    availableModels: params.availableModels,
    lowEndMode: params.lowEndMode,
  });

  const sectionsLoader = params.loadSections ?? loadSkillSections;
  const validIds = new Set(skill.outline.map((o) => o.id));
  const language = detectLanguageByUnicode(originalText);

  let usedSelectionCall = false;
  let keptSections: SkillSectionRecord[] = [];
  let omittedTitles: string[] = [];

  try {
    params.onStatus?.('Reading your Skill...', 1);

    const fitsWholeSkill = canFitWholeSkillInBudget(skill.outline, budgetTokens);

    if (fitsWholeSkill) {
      const allSections = await sectionsLoader(skill.id);
      const secMap = new Map(allSections.map((s) => [s.sectionId, s]));
      const enforced = enforceSectionTokenBudget({
        selectedIds: skill.outline.map((o) => o.id),
        sectionsById: secMap,
        outline: skill.outline,
        budgetTokens,
      });
      keptSections = enforced.keptSections;
      omittedTitles = enforced.omittedTitles;
    } else {
      usedSelectionCall = true;
      let selectedIds: string[] = [];

      if (!params.deadline?.isExpired(5000)) {
        try {
          const selectPrompts = buildSkillSelectPrompts({
            userInput: originalText,
            mode: params.mode,
            outline: skill.outline,
            maxSections: 8,
          });
          const selectCall = await executeStreamTextCall({
            label: 'skill-select',
            stage: 'Skill selection',
            prompt: selectPrompts.prompt,
            systemInstruction: selectPrompts.systemInstruction,
            model: resolvedModel,
            maxOutputTokens: 512,
            temperature: 0.2,
            responseMimeType: 'application/json',
            signal: params.signal,
            deadline: params.deadline,
            report: params.report,
            provider,
            transport: params.transport,
            candidateCount: params.candidateCount,
            onStatus: params.onLlmStatus,
            callTimeoutMs: 30_000,
            firstTokenTimeoutMs: 20_000,
            idleTimeoutMs: 15_000,
          });
          params.report?.recordCall(selectCall.res, 'skill-select', selectCall.startAbsMs, false, 'Skill selection');
          selectedIds = parseSelectedSectionIds(selectCall.res.text, validIds, 8);
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') throw err;
          selectedIds = [];
        }
      }

      if (selectedIds.length === 0) {
        selectedIds = scoreOutlineSectionsLocally({
          outline: skill.outline,
          keywordIndex: skill.keywordIndex || {},
          queryText: originalText,
          maxSections: 8,
          tokenBudget: budgetTokens,
        });
      }

      const loadedSelected = await sectionsLoader(skill.id, selectedIds);
      const secMap = new Map(loadedSelected.map((s) => [s.sectionId, s]));
      const enforced = enforceSectionTokenBudget({
        selectedIds,
        sectionsById: secMap,
        outline: skill.outline,
        budgetTokens,
      });
      keptSections = enforced.keptSections;
      omittedTitles = enforced.omittedTitles;
    }

    if (keptSections.length === 0) {
      return {
        applied: false,
        originalText,
        polishedText: originalText,
        skillBrief: null,
        usedSelectionCall,
        fallbackReason: 'Could not read sections from the selected Skill.',
      };
    }

    if (params.deadline?.isExpired(3000)) {
      return {
        applied: false,
        originalText,
        polishedText: originalText,
        skillBrief: null,
        usedSelectionCall,
        fallbackReason: 'Time budget reached before applying Skill.',
      };
    }

    params.onStatus?.('Applying your Skill...', 3);

    const applyPrompts = buildSkillApplyPrompts({
      sourceText: originalText,
      mode: params.mode,
      language,
      skillName: skill.name,
      sections: keptSections,
      omittedTitles,
    });

    const applyCall = await executeStreamTextCall({
      label: 'skill-apply',
      stage: 'Applying Skill',
      prompt: applyPrompts.prompt,
      systemInstruction: applyPrompts.systemInstruction,
      model: resolvedModel,
      maxOutputTokens: 2048,
      temperature: 0.45,
      responseMimeType: 'application/json',
      signal: params.signal,
      deadline: params.deadline,
      report: params.report,
      provider,
      transport: params.transport,
      candidateCount: params.candidateCount,
      onStatus: params.onLlmStatus,
      callTimeoutMs: 45_000,
      firstTokenTimeoutMs: 30_000,
      idleTimeoutMs: 20_000,
    });
    params.report?.recordCall(applyCall.res, 'skill-apply', applyCall.startAbsMs, false, 'Applying Skill');

    const validation = validateAndSanitizeSkillBrief({
      rawResponse: applyCall.res.text,
      originalText,
      mode: params.mode,
      validSectionIds: validIds,
      fallbackAppliedIds: keptSections.map((s) => s.sectionId),
    });

    if (!validation.ok || !validation.brief) {
      return {
        applied: false,
        originalText,
        polishedText: originalText,
        skillBrief: null,
        usedSelectionCall,
        fallbackReason: validation.reason || 'Skill output did not match safety checks.',
      };
    }

    // In Script mode, never replace/lose the user's exact script meaning or sentences:
    // keep the validated Skill direction & metadata while preserving the full script cleanly.
    const resolvedPolishedText =
      params.mode === 'script' ? originalText : validation.brief.polishedText;

    return {
      applied: true,
      originalText,
      polishedText: resolvedPolishedText,
      skillBrief: {
        ...validation.brief,
        polishedText: resolvedPolishedText,
      },
      usedSelectionCall,
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    const msg = err instanceof Error ? err.message : 'Skill step failed.';
    return {
      applied: false,
      originalText,
      polishedText: originalText,
      skillBrief: null,
      usedSelectionCall,
      fallbackReason: msg,
    };
  }
}
