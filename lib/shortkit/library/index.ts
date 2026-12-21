export {
  BODY_PRESET_IDS,
  BODY_PRESETS,
  CHARACTER_DEF_VERSION,
  CHARACTER_ID_RE,
  CHARACTER_TAGS,
  CharacterDefSchema,
  FaceSchema,
  HEX_COLOR_RE,
  Style3Schema,
  hashCharacterVisual,
  parseCharacterDef,
  type BodyPreset,
  type BodyPresetSpec,
  type CharacterDef,
  type CharacterIssue,
  type CharacterTag,
} from './character';

export {
  EXPRESSION_IDS,
  EXPRESSION_META,
  EXPRESSION_PRESETS,
  applyExpression,
  type ExpressionId,
  type ExpressionMeta,
} from './expressions';

export { BUILTIN_CHARACTER_DEFS } from './builtinCharacters';

export {
  clearCustomCharacters,
  getCharacterDef,
  isBuiltinCharacter,
  listCharacters,
  registerCharacter,
  toCastMember,
  unregisterCharacter,
  type RegisterCharacterResult,
} from './registry';
