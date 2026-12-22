export {
  PROP_CATEGORIES,
  PROP_DEF_VERSION,
  PROP_GRIP_MODES,
  PROP_HEX_RE,
  PROP_ID_RE,
  PROP_SHAPES,
  PROP_SOURCES,
  PROP_TONES,
  PropDefSchema,
  PropGripSchema,
  PropPartSchema,
  checkProp,
  parsePropDef,
  type PropCategory,
  type PropDef,
  type PropGrip,
  type PropGripMode,
  type PropIssue,
  type PropPart,
  type PropShape,
  type PropSource,
  type PropTone,
} from './types';

export {
  propAttachTransform,
  type JointsLike,
  type PropAttachTransform,
} from './attach';

export {
  buildProp,
  clearLibraryPropCaches,
  disposeProp,
  libraryPropCacheSize,
} from './build';

export {
  BUILTIN_PROPS,
  clearCustomProps,
  getProp,
  isBuiltinProp,
  isStoryProp,
  listProps,
  propsForHint,
  registerProp,
  renderPropCatalogText,
  unregisterProp,
  type RegisterPropResult,
} from './registry';
