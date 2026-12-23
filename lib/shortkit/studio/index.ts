export {
  STUDIO_LIMITS,
  isAbortError,
  isFatalAuthOrCreditError,
  type StudioErrorLike,
  type StudioIssue,
  type StudioLibrary,
  type StudioLlm,
  type StudioLlmRequest,
  type StudioProgress,
  type StudioStage,
} from './host';

export {
  StudioWorldRecipeSchema,
  autoAnchors,
  ensureDefaultStillCams,
  ensureGround,
  ensureNightLife,
  hashRecipe,
  makeStudioId,
  recipeToWorld,
  sanitizePlaceKey,
  type RecipeToWorldOptions,
  type RecipeToWorldResult,
  type StudioWorldRecipe,
  type WorldRecipe,
} from './recipe';

export {
  STUDIO_PALETTE_EXAMPLE,
  STUDIO_PROP_EXAMPLES,
  STUDIO_WORLD_EXAMPLES,
  type StudioWorldExample,
} from './examples';

export {
  SECURITY_NOTICE,
  WORLD_RECIPE_CONTRACT,
  WORLD_STYLE_GUIDE,
  promptTotalChars,
  sanitizeUserText,
  wrapUntrustedUserData,
  type StudioPromptPair,
} from './prompts/styleGuide';

export {
  WORLD_PROMPT_CAPS,
  buildComposePrompt,
  buildImprovePrompt,
  buildPlanPrompt,
  buildRepairPrompt,
  summarizeWorldForPrompt,
  type ComposePromptInput,
  type ImprovePromptInput,
  type PlanPromptInput,
  type RepairPromptInput,
} from './prompts/worldPrompts';

export { PROP_PROMPT_MAX_CHARS, buildPropPrompt } from './prompts/propPrompts';
export { PALETTE_PROMPT_MAX_CHARS, buildPalettePrompt } from './prompts/palettePrompts';

export {
  PLACE_KEYWORD_TAGS,
  PLACE_MODE_THRESHOLDS,
  decidePlaceMode,
  extractTagsFromText,
  matchTemplates,
  resolvePlace,
  type MatchTemplatesOptions,
  type PlaceDecisionMode,
  type ResolvePlaceHost,
  type ResolvePlaceRequest,
  type ResolvePlaceResult,
  type TemplateMatch,
} from './resolvePlace';

export {
  createWorld,
  type CreateWorldHost,
  type CreateWorldRequest,
  type CreateWorldResult,
} from './createWorld';

export {
  checkPropLookRules,
  createProp,
  estimatePropBoundsPure,
  type CreatePropRequest,
  type CreatePropResult,
  type PropBounds,
  type PropLookCheck,
} from './createProp';

export {
  checkPaletteHarmony,
  createPalette,
  type CreatePaletteRequest,
  type CreatePaletteResult,
  type PaletteHarmonyCheck,
} from './createPalette';
