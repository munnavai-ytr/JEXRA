export {
  ease,
  interpolateNumber,
  interpolateVec3,
  interpolateColor,
  resolveColor,
  evalNumAnim,
  evalVec3Anim,
  evalScaleAnim,
  resolvePropsColors,
} from './ease';
export { evaluateBehavior, applyBehaviors } from './behaviors';
export type { BehaviorTransformState, BehaviorContext } from './behaviors';
export {
  layoutScenes,
  locateTime,
  evaluateCaptionsAt,
  evaluateSceneAt,
  evaluateFrame,
  skeletonFromPlan,
} from './timeline';
export {
  CAPTION_PHRASE_LINE_GAP_SEC,
  CAPTION_PHRASE_MAX_WORDS,
  CAPTION_PHRASE_MAX_ROWS,
  CAPTION_PHRASE_MAX_WIDTH_RATIO,
  CAPTION_PHRASE_SILENCE_HIDE_SEC,
  buildCaptionPhrases,
  estimateCaptionWordWidth,
  getPhrasesForSpec,
} from './captionPhrases';
export type {
  CaptionPhraseWordItem,
  CaptionPhrase,
  BuildCaptionPhrasesOptions,
} from './captionPhrases';
export { resolveClips, getOutputDurationSec, initClips, evaluateClipView } from './clips';
export type { ResolvedClip, FrameView } from './clips';
export type {
  SceneLayoutResult,
  LocatedTime,
  FrameNode,
  FrameEffect,
  FrameCaptionWord,
  FrameState,
} from './timeline';
