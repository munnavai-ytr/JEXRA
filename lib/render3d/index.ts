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
  DEG2RAD,
  applyFrameCamera,
  transitionParams,
} from './math';
export type {
  TransitionType,
  TransitionDir,
  TransitionParams,
} from './math';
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
  clampCaptionSizeStep,
  parseCaptionStyleId,
  captionStyleId,
  getCaptionPreset,
  fitFontSize,
  captionPopScale,
  computeCaptionLayout,
  getCaptionFontRequests,
  ensureCaptionFontsLoaded,
  resolveCaptionStrokeRatio,
  drawCaptions,
} from './captions';
export type {
  CaptionPreset,
  CaptionSize,
  CaptionColor,
  CaptionPosition,
  CaptionFontId,
  CaptionAnimId,
  CaptionOutlineId,
  CaptionBoxId,
  CaptionFontSpec,
  CaptionFontFaceLoader,
  CaptionTextMeasureResult,
  CaptionTextMeasurer,
  CaptionLayout,
  CaptionStyleSpec,
} from './captions';
export { getCaptionDrawOptions } from './captionOptions';
export type { CaptionDrawOptions } from './captionOptions';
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
export { createVideoRenderer } from './renderer';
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

