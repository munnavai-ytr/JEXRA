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
import {
  computeSkillApplyMaxOutputTokens,
  computeSkillSelectMaxOutputTokens,
  extractJsonErrorPosition,
} from '@/lib/engine/planTokenBudget';
import { scoreOutlineSectionsLocally } from '@/lib/skillChunker';
import { loadSkillSections } from '@/lib/cryptoVault';
import { LlmAuthError, LlmProvider, LlmStatusEvent } from '@/lib/llm/provider';
import {
  GeminiModel,
  ProjectMode,
  SkillBrief,
  SkillRecord,
  SkillSectionRecord,
} from '@/lib/types';
import {
  CODE_VIDEO_STAGE_BUDGET_MS,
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
  let availableModels = params.availableModels;
  if (!availableModels || availableModels.length === 0) {
    try {
      const { useAppStore } = await import('@/store/useAppStore');
      const st = useAppStore.getState();
      if (Array.isArray(st.models) && st.models.length > 0) {
        availableModels = st.models;
      }
    } catch {
      // Optional in tests
    }
  }
  const budgetTokens = computeSkillTokenBudget({
    modelId: resolvedModel,
    availableModels,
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
          const selectMaxOut = computeSkillSelectMaxOutputTokens({
            maxSections: 8,
            modelId: resolvedModel,
            availableModels,
          });
          const selectCall = await executeStreamTextCall({
            label: 'skill-select',
            stage: 'Skill selection',
            prompt: selectPrompts.prompt,
            systemInstruction: selectPrompts.systemInstruction,
            model: resolvedModel,
            maxOutputTokens: selectMaxOut,
            temperature: 0.2,
            responseMimeType: 'application/json',
            signal: params.signal,
            deadline: params.deadline,
            report: params.report,
            provider,
            transport: params.transport,
            candidateCount: params.candidateCount,
            onStatus: params.onLlmStatus,
            callTimeoutMs: 42_000,
            firstTokenTimeoutMs: 20_000,
            idleTimeoutMs: 15_000,
          });
          params.report?.recordCall(
            selectCall.res,
            'skill-select',
            selectCall.startAbsMs,
            false,
            'Skill selection',
            selectMaxOut
          );
          selectedIds = parseSelectedSectionIds(selectCall.res.text, validIds, 8);

          if (
            (selectCall.res.finishReason === 'MAX_TOKENS' || selectedIds.length === 0) &&
            !params.deadline?.isExpired(4000)
          ) {
            params.report?.markLastTimelineItemParseFailure({
              responseFailureKind:
                selectCall.res.finishReason === 'MAX_TOKENS' ? 'truncated' : 'invalid_json',
              error: `skill-select ${selectCall.res.finishReason === 'MAX_TOKENS' ? 'truncated' : 'invalid JSON'}`,
            });
            const selectUsedModel = selectCall.res.modelUsed || resolvedModel;
            const selectRetryMaxOut = computeSkillSelectMaxOutputTokens({
              maxSections: 8,
              modelId: selectUsedModel,
              availableModels,
              retry: true,
            });
            const selectRetry = await executeStreamTextCall({
              label: 'skill-select-retry',
              stage: 'Skill selection',
              prompt: `${selectPrompts.prompt}\n\nIMPORTANT: Return ONLY compact JSON {"selectedSectionIds":[...],"reason":"brief"}.`,
              systemInstruction: selectPrompts.systemInstruction,
              model: selectUsedModel,
              maxOutputTokens: selectRetryMaxOut,
              temperature: 0.1,
              responseMimeType: 'application/json',
              signal: params.signal,
              backupEnabled: false,
              deadline: params.deadline,
              report: params.report,
              provider,
              transport: params.transport,
              candidateCount: 1,
              onStatus: params.onLlmStatus,
              callTimeoutMs: 35_000,
              firstTokenTimeoutMs: 20_000,
              idleTimeoutMs: 15_000,
            });
            params.report?.recordCall(
              selectRetry.res,
              'skill-select-retry',
              selectRetry.startAbsMs,
              false,
              'Skill selection',
              selectRetryMaxOut
            );
            const retryIds = parseSelectedSectionIds(selectRetry.res.text, validIds, 8);
            if (retryIds.length > 0) {
              selectedIds = retryIds;
            }
          }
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

    const applyMaxOut = computeSkillApplyMaxOutputTokens({
      sourceText: originalText,
      mode: params.mode,
      language,
      modelId: resolvedModel,
      availableModels,
    });
    const applyCall = await executeStreamTextCall({
      label: 'skill-apply',
      stage: 'Applying Skill',
      prompt: applyPrompts.prompt,
      systemInstruction: applyPrompts.systemInstruction,
      model: resolvedModel,
      maxOutputTokens: applyMaxOut,
      temperature: 0.45,
      responseMimeType: 'application/json',
      signal: params.signal,
      deadline: params.deadline,
      report: params.report,
      provider,
      transport: params.transport,
      candidateCount: params.candidateCount,
      onStatus: params.onLlmStatus,
      callTimeoutMs: CODE_VIDEO_STAGE_BUDGET_MS.skillDirector,
      firstTokenTimeoutMs: 30_000,
      idleTimeoutMs: 20_000,
    });
    params.report?.recordCall(
      applyCall.res,
      'skill-apply',
      applyCall.startAbsMs,
      false,
      'Applying Skill',
      applyMaxOut
    );

    let validation = validateAndSanitizeSkillBrief({
      rawResponse: applyCall.res.text,
      originalText,
      mode: params.mode,
      validSectionIds: validIds,
      fallbackAppliedIds: keptSections.map((s) => s.sectionId),
    });

    const applyNeedsRetry =
      applyCall.res.finishReason === 'MAX_TOKENS' ||
      (!validation.ok && /unreadable json|not a json object|empty/i.test(validation.reason || ''));

    if (applyNeedsRetry && !params.deadline?.isExpired(4000)) {
      params.report?.markLastTimelineItemParseFailure({
        jsonErrorPosition: extractJsonErrorPosition(validation.reason || ''),
        responseFailureKind:
          applyCall.res.finishReason === 'MAX_TOKENS' ? 'truncated' : 'invalid_json',
        error: validation.reason,
      });
      const applyUsedModel = applyCall.res.modelUsed || resolvedModel;
      const applyRetryMaxOut = computeSkillApplyMaxOutputTokens({
        sourceText: originalText,
        mode: params.mode,
        language,
        modelId: applyUsedModel,
        availableModels,
        retry: true,
      });
      const applyRetry = await executeStreamTextCall({
        label: 'skill-apply-retry',
        stage: 'Applying Skill',
        prompt: `${applyPrompts.prompt}\n\nIMPORTANT: Keep direction strings concise (<= 8 words each) and howApplied <= 120 chars while returning complete valid JSON.`,
        systemInstruction: applyPrompts.systemInstruction,
        model: applyUsedModel,
        maxOutputTokens: applyRetryMaxOut,
        temperature: 0.25,
        responseMimeType: 'application/json',
        signal: params.signal,
        backupEnabled: false,
        deadline: params.deadline,
        report: params.report,
        provider,
        transport: params.transport,
        candidateCount: 1,
        onStatus: params.onLlmStatus,
        callTimeoutMs: CODE_VIDEO_STAGE_BUDGET_MS.skillDirector,
        firstTokenTimeoutMs: 30_000,
        idleTimeoutMs: 20_000,
      });
      params.report?.recordCall(
        applyRetry.res,
        'skill-apply-retry',
        applyRetry.startAbsMs,
        false,
        'Applying Skill',
        applyRetryMaxOut
      );
      validation = validateAndSanitizeSkillBrief({
        rawResponse: applyRetry.res.text,
        originalText,
        mode: params.mode,
        validSectionIds: validIds,
        fallbackAppliedIds: keptSections.map((s) => s.sectionId),
      });
    }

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
    if ((err instanceof DOMException && err.name === 'AbortError') || err instanceof LlmAuthError) {
      throw err;
    }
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
