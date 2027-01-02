export {
  QUALITY_TIERS,
  LIGHT_INTENSITY_SCALE,
  RendererInitError,
} from './types';
export type {
  RenderQuality,
  RenderLook,
  AssetResolver,
  RenderInfo,
  QualityTierSpec,
  VideoRenderer,
  CreateVideoRendererOptions,
  RendererContext,
  NodeRendererDef,
} from './types';
export {
  ASPECT_9_16,
  VIEW_FRAME_W,
  VIEW_FRAME_H,
  DEG2RAD,
  TRANSITION_MODE_BY_TYPE,
  TRANSITION_LABELS,
  TRANSITION_GROUPS,
  applyFrameCamera,
  computeViewOffsetRect,
  applyCameraViewOffset,
  transitionParams,
} from './math';
export type {
  ViewOffsetRect,
  TransitionType,
  TransitionDir,
  TransitionGroupId,
  TransitionParams,
} from './math';
export { FULLSCREEN_VERT, COMPOSITE_FRAG } from './shaders';
export { createRendererRegistry } from './registry';
export type { RendererRegistry } from './registry';
export { SceneGraphCache, propsShallowEqual } from './cache';
export {
  applyNodeTransform,
  buildUnitPrimGeometry,
  createOutlineShaderMaterial,
  createToonGradientTexture,
  groupRendererDef,
  primRendererDef,
  lightRendererDef,
  groundRendererDef,
  imageRendererDef,
  registerCoreRenderers,
} from './coreRenderers';
export {
  CAPTION_FONT_STACK,
  CAPTION_PRESETS,
  CAPTION_SIZES,
  CAPTION_COLORS,
  CAPTION_POSITIONS,
  CAPTION_FONTS,
  CAPTION_ANIMS,
  CAPTION_OUT_ANIMS,
  CAPTION_OUTLINES,
  CAPTION_BOXES,
  CAPTION_FONT_SPECS,
  CAPTION_OUTLINE_RATIOS,
  CAPTION_BOX_COLORS,
  CAPTION_SIZE_RATIOS,
  CAPTION_COLOR_HEX,
  CAPTION_POSITION_Y,
  DEFAULT_CAPTION_STYLE,
  MAX_CAPTION_STYLE_ID_LEN,
  PHRASE_FONT_SIZE_SCALE,
  PHRASE_DEFAULT_STROKE_RATIO,
  clampCaptionSizeStep,
  parseCaptionStyleId,
  captionStyleId,
  getCaptionPreset,
  fitFontSize,
  captionPopScale,
  computeCaptionBounds,
  computeCaptionBoundsForSpec,
  computeCaptionLayout,
  resolveCaptionPlacement,
  resolvePhraseBaseFontPx,
  resolveEffectiveCaptionFontId,
  resolveFontConfig,
  collectRequiredCaptionFontLoads,
  getCaptionFontRequests,
  ensureCaptionFontsLoaded,
  resolveCaptionStrokeRatio,
  drawCaptions,
} from './captions';
export type {
  CaptionBounds,
  CaptionPlacement,
  CaptionPreset,
  CaptionSize,
  CaptionColor,
  CaptionPosition,
  CaptionFontId,
  CaptionAnimId,
  CaptionOutAnimId,
  CaptionOutlineId,
  CaptionBoxId,
  CaptionFontSpec,
  CaptionFontFaceLoader,
  CaptionTextMeasureResult,
  CaptionTextMeasurer,
  CaptionLayout,
  CaptionStyleSpec,
} from './captions';
export {
  CAPTION_IN_ANIMS,
  CAPTION_IN_ANIM_LABELS,
  CAPTION_IN_ANIM_BASE_WINDOWS,
  CAPTION_OUT_ANIM_LABELS,
  CAPTION_ANIM_SPEED_MIN,
  CAPTION_ANIM_SPEED_MAX,
  CAPTION_ANIM_SPEED_DEFAULT,
  CAPTION_IN_WINDOW_MAX,
  CAPTION_OUT_BASE_WINDOW,
  CAPTION_OUT_WINDOW_MAX,
  GLITCH_COPY_CYAN,
  GLITCH_COPY_MAGENTA,
  clampAnimSpeed,
  computeInAnimWindow,
  computeOutAnimWindow,
  evalInAnim,
  evalOutAnim,
  evalCaptionAnim,
  evalWordWaveOffset,
  segmentGraphemes,
  computeGraphemeReveal,
  computeTypewriterClipRect,
  computeAnimClipRect,
} from './captionAnims';
export type {
  CaptionAnimClipMode,
  CaptionAnimTransform,
  GraphemeRevealInfo,
  TypewriterClipRect,
} from './captionAnims';
export { getCaptionDrawOptions } from './captionOptions';
export type { CaptionDrawOptions } from './captionOptions';
export {
  BIG_WORD_COLORS,
  CAPTION_PHRASE_STYLE_LABELS,
  PHRASE_STYLE_DEFAULT_FONTS,
  PHRASE_STYLE_LINE_HEIGHT,
  PHRASE_STYLE_SECONDARY_FONTS,
  POWER_WORD_COLORS,
  clearPhraseLayoutCache,
  computePhraseContentBounds,
  drawPhraseCaptions,
  findImportantWordIndex,
  getPhraseStyleDefaultFontId,
  getPhraseStyleSecondaryFontId,
  matchPhraseEmoji,
  resolveInitialPhraseStyleTab,
  resolvePhraseLayout,
  resolvePhraseStyleLanguageTab,
} from './phraseStyles';
export type {
  PhraseContentBounds,
  PhraseMeasureContext,
  PhraseStyleLanguageTab,
  ResolvePhraseLayoutInput,
} from './phraseStyles';
export { createProceduralAssetCanvas } from './env';
export {
  ENV_INTENSITY,
  FALLBACK_LIGHT_INTENSITY,
  ENV_WIDTH,
  ENV_HEIGHT,
  buildStudioEnvPixels,
  createStudioEnvironmentTarget,
} from './environment';
export {
  EXPORT_BENCH_FRAME_COUNT,
  summarizeBenchmark,
} from './benchmark';
export type { BenchmarkSummary } from './benchmark';
export { createVideoRenderer, shouldClearSceneCache } from './renderer';
export {
  recordContextLost,
  recordContextRestored,
  getContextEventCounts,
  getWebGLContextsAlive,
  setPreviewSleepingState,
  isPreviewSleepingNow,
} from './gfxStats';
export { normalizedToNdc, formatPickLabel } from './picking';
export type { PickResult } from './picking';

