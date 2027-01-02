import { z } from 'zod';
import { CAPTION_FONT_IDS } from '@/lib/fonts/catalog';

export const ENGINE_SPEC_VERSION = 1 as const;

export const ENGINE_LIMITS = {
  scenes: 24,
  nodesPerScene: 150,
  totalNodes: 1500,
  treeDepth: 6,
  trianglesPerScene: 120_000,
  drawsPerScene: 200,
  keysPerTrack: 64,
  behaviorsPerNode: 3,
  effectsPerScene: 6,
  captionWords: 400,
  jsonBytes: 200_000,
  seconds: 60,
  editClips: 40,
  keysPerClip: 10,
  voiceClips: 40,
} as const;

export const SPEC_BOUNDS = {
  posMin: -200,
  posMax: 200,
  rotMin: -3600,
  rotMax: 3600,
  scaleMin: 0.001,
  scaleMax: 100,
  rpsMax: 8,
  hzMax: 8,
  ampMax: 50,
  sceneDurMin: 0.5,
  sceneDurMax: 30,
  totalDurMin: 1,
  totalDurMax: 60,
  transitionDurMax: 1.5,
  fovMin: 15,
  fovMax: 90,
  voiceGainMax: 1.5,
  voiceFadeMax: 3,
  clipDurMin: 0.5,
  voiceClipDurMin: 0.2,
  clipZoomMin: 1,
  clipZoomMax: 3,
  clipOffsetMax: 0.5,
  editedTotalDurMax: 180,
  speedMin: 0.25,
  speedMax: 4,
} as const;

export const HEX_REGEX = /^#[0-9a-fA-F]{6}$/;
export const PALETTE_REF_REGEX = /^\$(?:bg|[0-7])$/;

export const HexSchema = z.string().regex(HEX_REGEX, 'Expected #RRGGBB hex color');
export const ColorSchema = z.string().refine(
  (val) => HEX_REGEX.test(val) || PALETTE_REF_REGEX.test(val),
  'Expected #RRGGBB hex color or palette ref ($bg, $0..$7)'
);

const FiniteNum = z.number().finite();

export const Vec2Schema = z.tuple([
  FiniteNum.min(0.001).max(200),
  FiniteNum.min(0.001).max(200),
]);

export const Vec3Schema = z.tuple([
  FiniteNum.min(SPEC_BOUNDS.posMin).max(SPEC_BOUNDS.posMax),
  FiniteNum.min(SPEC_BOUNDS.posMin).max(SPEC_BOUNDS.posMax),
  FiniteNum.min(SPEC_BOUNDS.posMin).max(SPEC_BOUNDS.posMax),
]);

export const ScaleVec3Schema = z.tuple([
  FiniteNum.min(SPEC_BOUNDS.scaleMin).max(SPEC_BOUNDS.scaleMax),
  FiniteNum.min(SPEC_BOUNDS.scaleMin).max(SPEC_BOUNDS.scaleMax),
  FiniteNum.min(SPEC_BOUNDS.scaleMin).max(SPEC_BOUNDS.scaleMax),
]);

export const RotVec3Schema = z.tuple([
  FiniteNum.min(SPEC_BOUNDS.rotMin).max(SPEC_BOUNDS.rotMax),
  FiniteNum.min(SPEC_BOUNDS.rotMin).max(SPEC_BOUNDS.rotMax),
  FiniteNum.min(SPEC_BOUNDS.rotMin).max(SPEC_BOUNDS.rotMax),
]);

export const EaseSchema = z.enum([
  'linear',
  'in',
  'out',
  'inOut',
  'inCubic',
  'outCubic',
  'inOutCubic',
  'outBack',
  'inBack',
  'outElastic',
  'outBounce',
  'step',
]);

function checkStrictlyIncreasingKeys(
  keys: readonly { t: number }[],
  ctx: z.RefinementCtx
) {
  for (let i = 1; i < keys.length; i += 1) {
    if (keys[i].t <= keys[i - 1].t) {
      ctx.addIssue({
        code: 'custom',
        path: ['keys', i, 't'],
        message: 'Keyframe times must be strictly increasing',
      });
    }
  }
}

export const NumKeySchema = z
  .object({
    t: FiniteNum.min(0).max(SPEC_BOUNDS.sceneDurMax),
    v: FiniteNum.min(-10_000).max(10_000),
    ease: EaseSchema.optional(),
  })
  .strict();

export const NumAnimSchema = z.union([
  FiniteNum.min(-10_000).max(10_000),
  z
    .object({
      keys: z.array(NumKeySchema).min(1).max(ENGINE_LIMITS.keysPerTrack),
    })
    .strict()
    .superRefine((track, ctx) => checkStrictlyIncreasingKeys(track.keys, ctx)),
]);

export const Vec3KeySchema = z
  .object({
    t: FiniteNum.min(0).max(SPEC_BOUNDS.sceneDurMax),
    v: Vec3Schema,
    ease: EaseSchema.optional(),
  })
  .strict();

export const Vec3AnimSchema = z.union([
  Vec3Schema,
  z
    .object({
      keys: z.array(Vec3KeySchema).min(1).max(ENGINE_LIMITS.keysPerTrack),
    })
    .strict()
    .superRefine((track, ctx) => checkStrictlyIncreasingKeys(track.keys, ctx)),
]);

export const ScaleNumKeySchema = z
  .object({
    t: FiniteNum.min(0).max(SPEC_BOUNDS.sceneDurMax),
    v: FiniteNum.min(SPEC_BOUNDS.scaleMin).max(SPEC_BOUNDS.scaleMax),
    ease: EaseSchema.optional(),
  })
  .strict();

export const ScaleVec3KeySchema = z
  .object({
    t: FiniteNum.min(0).max(SPEC_BOUNDS.sceneDurMax),
    v: ScaleVec3Schema,
    ease: EaseSchema.optional(),
  })
  .strict();

export const ScaleAnimSchema = z.union([
  ScaleVec3Schema,
  FiniteNum.min(SPEC_BOUNDS.scaleMin).max(SPEC_BOUNDS.scaleMax),
  z
    .object({
      keys: z.array(ScaleVec3KeySchema).min(1).max(ENGINE_LIMITS.keysPerTrack),
    })
    .strict()
    .superRefine((track, ctx) => checkStrictlyIncreasingKeys(track.keys, ctx)),
  z
    .object({
      keys: z.array(ScaleNumKeySchema).min(1).max(ENGINE_LIMITS.keysPerTrack),
    })
    .strict()
    .superRefine((track, ctx) => checkStrictlyIncreasingKeys(track.keys, ctx)),
]);

export const RotKeySchema = z
  .object({
    t: FiniteNum.min(0).max(SPEC_BOUNDS.sceneDurMax),
    v: RotVec3Schema,
    ease: EaseSchema.optional(),
  })
  .strict();

export const RotAnimSchema = z.union([
  RotVec3Schema,
  z
    .object({
      keys: z.array(RotKeySchema).min(1).max(ENGINE_LIMITS.keysPerTrack),
    })
    .strict()
    .superRefine((track, ctx) => checkStrictlyIncreasingKeys(track.keys, ctx)),
]);

export const AxisSchema = z.enum(['x', 'y', 'z']);

export const BehaviorSchema = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('spin'),
      axis: AxisSchema,
      rps: FiniteNum.min(-SPEC_BOUNDS.rpsMax).max(SPEC_BOUNDS.rpsMax),
    })
    .strict(),
  z
    .object({
      type: z.literal('bob'),
      axis: AxisSchema,
      amp: FiniteNum.min(0).max(SPEC_BOUNDS.ampMax),
      hz: FiniteNum.min(0).max(SPEC_BOUNDS.hzMax),
      phase: FiniteNum.min(-100).max(100).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal('orbit'),
      center: Vec3Schema,
      radius: FiniteNum.min(0).max(SPEC_BOUNDS.posMax),
      heightAmp: FiniteNum.min(0).max(SPEC_BOUNDS.ampMax).optional(),
      rps: FiniteNum.min(-SPEC_BOUNDS.rpsMax).max(SPEC_BOUNDS.rpsMax),
      phase: FiniteNum.min(-100).max(100).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal('shake'),
      amp: FiniteNum.min(0).max(SPEC_BOUNDS.ampMax),
      hz: FiniteNum.min(0).max(SPEC_BOUNDS.hzMax),
    })
    .strict(),
  z
    .object({
      type: z.literal('pulse'),
      amp: FiniteNum.min(0).max(SPEC_BOUNDS.ampMax),
      hz: FiniteNum.min(0).max(SPEC_BOUNDS.hzMax),
    })
    .strict(),
  z
    .object({
      type: z.literal('follow'),
      nodeId: z.string().min(1).max(64),
      offset: Vec3Schema,
    })
    .strict(),
]);

export const EffectUseSchema = z
  .object({
    module: z.string().min(1).max(64),
    props: z.record(z.string(), z.unknown()),
    from: FiniteNum.min(0).max(SPEC_BOUNDS.sceneDurMax).optional(),
    to: FiniteNum.min(0).max(SPEC_BOUNDS.sceneDurMax).optional(),
  })
  .strict();

export const TransformSchema = z
  .object({
    pos: Vec3AnimSchema.optional(),
    rot: RotAnimSchema.optional(),
    scale: ScaleAnimSchema.optional(),
  })
  .strict();

export const VisibleWindowSchema = z
  .object({
    from: FiniteNum.min(0).max(SPEC_BOUNDS.sceneDurMax).optional(),
    to: FiniteNum.min(0).max(SPEC_BOUNDS.sceneDurMax).optional(),
  })
  .strict();

export interface SpecNode {
  id: string;
  module: string;
  props: Record<string, unknown>;
  transform?: {
    pos?: Vec3Anim;
    rot?: Vec3Anim;
    scale?: Vec3Anim | NumAnim;
  };
  visible?: {
    from?: number;
    to?: number;
  };
  behaviors?: Behavior[];
  children?: SpecNode[];
}

export const NodeSchema: z.ZodType<SpecNode> = z.lazy(() =>
  z
    .object({
      id: z.string().min(1).max(64),
      module: z.string().min(1).max(64),
      props: z.record(z.string(), z.unknown()),
      transform: TransformSchema.optional(),
      visible: VisibleWindowSchema.optional(),
      behaviors: z.array(BehaviorSchema).max(ENGINE_LIMITS.behaviorsPerNode).optional(),
      children: z.array(NodeSchema).optional(),
    })
    .strict()
);

function countNodesAndMaxDepth(
  nodes: readonly SpecNode[],
  depth = 1
): { count: number; maxDepth: number } {
  let count = 0;
  let maxDepth = nodes.length > 0 ? depth : depth - 1;
  for (const node of nodes) {
    count += 1;
    if (node.children && node.children.length > 0) {
      const sub = countNodesAndMaxDepth(node.children, depth + 1);
      count += sub.count;
      if (sub.maxDepth > maxDepth) maxDepth = sub.maxDepth;
    }
  }
  return { count, maxDepth };
}

export const CameraSchema = z
  .object({
    fovDeg: FiniteNum.min(SPEC_BOUNDS.fovMin).max(SPEC_BOUNDS.fovMax),
    pos: Vec3AnimSchema,
    target: Vec3AnimSchema,
    roll: NumAnimSchema.optional(),
    behaviors: z.array(BehaviorSchema).max(ENGINE_LIMITS.behaviorsPerNode).optional(),
  })
  .strict();

export const BASIC_TRANSITION_TYPES = [
  'cut',
  'fade',
  'slide',
  'zoom',
  'wipe',
] as const;

export const TRENDING_TRANSITION_TYPES = [
  'dip_black',
  'white_flash',
  'blur',
  'zoom_swipe',
  'pull_out',
  'flash_zoom',
  'bounce_drop',
  'shake',
  'glitch',
  'liquid',
  'light_sweep',
  'spin',
  'heat_flash',
  'flip',
  'echo',
  'stretch',
] as const;

export const JEXRA_TRANSITION_TYPES = [
  'voxel_build',
  'portal_ring',
  'ink_spread',
  'paper_tear',
  'shutter',
  'amber_sweep',
] as const;

export const TRANSITION_TYPE_IDS = [
  ...BASIC_TRANSITION_TYPES,
  ...TRENDING_TRANSITION_TYPES,
  ...JEXRA_TRANSITION_TYPES,
] as const;

export type TransitionTypeId = (typeof TRANSITION_TYPE_IDS)[number];

export const TRANSITION_TYPE_ID_SET: ReadonlySet<string> = new Set<string>(TRANSITION_TYPE_IDS);

export function isValidTransitionType(value: unknown): value is TransitionTypeId {
  return typeof value === 'string' && TRANSITION_TYPE_ID_SET.has(value);
}

export const TransitionInSchema = z
  .object({
    type: z.enum(TRANSITION_TYPE_IDS),
    dur: FiniteNum.min(0).max(SPEC_BOUNDS.transitionDurMax),
    dir: z.enum(['l', 'r', 'u', 'd']).optional(),
  })
  .strict();

export const BackgroundSchema = z
  .object({
    kind: z.enum(['color', 'gradient']),
    a: ColorSchema,
    b: ColorSchema.optional(),
    angleDeg: FiniteNum.min(-360).max(360).optional(),
  })
  .strict();

export const SceneSchema = z
  .object({
    id: z.string().min(1).max(64),
    beatId: z.string().min(1).max(32).optional(),
    start: FiniteNum.min(0).max(SPEC_BOUNDS.totalDurMax),
    dur: FiniteNum.min(SPEC_BOUNDS.sceneDurMin).max(SPEC_BOUNDS.sceneDurMax),
    transitionIn: TransitionInSchema.optional(),
    background: BackgroundSchema.optional(),
    camera: CameraSchema,
    nodes: z.array(NodeSchema).max(ENGINE_LIMITS.nodesPerScene),
    effects: z.array(EffectUseSchema).max(ENGINE_LIMITS.effectsPerScene).optional(),
  })
  .strict()
  .superRefine((scene, ctx) => {
    const { count, maxDepth } = countNodesAndMaxDepth(scene.nodes, 1);
    if (count > ENGINE_LIMITS.nodesPerScene) {
      ctx.addIssue({
        code: 'custom',
        path: ['nodes'],
        message: `Scene node count (${count}) exceeds limit (${ENGINE_LIMITS.nodesPerScene})`,
      });
    }
    if (maxDepth > ENGINE_LIMITS.treeDepth) {
      ctx.addIssue({
        code: 'custom',
        path: ['nodes'],
        message: `Scene tree depth (${maxDepth}) exceeds limit (${ENGINE_LIMITS.treeDepth})`,
      });
    }
  });

export const CAPTION_PHRASE_STYLE_IDS = [
  'box_pop',
  'yellow_word',
  'blue_word',
  'stack',
  'build_up',
  'typing',
  'big_word',
  'dim_to_white',
  'marker',
  'black_bar',
  'emoji_pop',
  'karaoke_fill',
  'power_words',
  'neon_glow',
  'gradient_pop',
  'impact_slam',
  'underline_swipe',
  'chat_bubble',
  'pop_3d',
  'size_focus',
  'editorial_mix',
] as const;

export type CaptionPhraseStyleId = (typeof CAPTION_PHRASE_STYLE_IDS)[number];

export const CAPTION_PHRASE_STYLE_ID_SET: ReadonlySet<string> = new Set<string>(
  CAPTION_PHRASE_STYLE_IDS
);

export function isValidCaptionPhraseStyleId(
  id: string | undefined | null
): id is CaptionPhraseStyleId {
  return typeof id === 'string' && CAPTION_PHRASE_STYLE_ID_SET.has(id);
}

export const CaptionPhraseStyleSchema = z.enum(CAPTION_PHRASE_STYLE_IDS);

export const CaptionWordSchema = z
  .object({
    t0: FiniteNum.min(0).max(SPEC_BOUNDS.editedTotalDurMax),
    t1: FiniteNum.min(0).max(SPEC_BOUNDS.editedTotalDurMax),
    text: z.string().min(1).max(40),
    brk: z.boolean().optional(),
    phraseStyle: CaptionPhraseStyleSchema.optional(),
  })
  .strict();

export const CAPTION_IN_ANIM_IDS = [
  'none',
  'fade',
  'pop',
  'rise',
  'drop',
  'slide_left',
  'slide_right',
  'zoom_in',
  'bounce',
  'spin',
  'typewriter',
  'stamp',
  'elastic',
  'shake',
  'flip',
  'swing',
  'wipe',
  'glitch',
  'stretch',
  'word_wave',
  'mask_up',
] as const;

export const CAPTION_OUT_ANIM_IDS = [
  'none',
  'fade',
  'shrink',
  'slide_up',
  'slide_down',
  'zoom_out',
  'spin',
] as const;

export const CAPTION_ANIM_SPEED_MIN = 0.5;
export const CAPTION_ANIM_SPEED_MAX = 2.0;
export const CAPTION_ANIM_SPEED_DEFAULT = 1.0;

export const CaptionFontSchema = z.enum(CAPTION_FONT_IDS);
export const CaptionAnimSchema = z.enum(CAPTION_IN_ANIM_IDS);
export const CaptionAnimOutSchema = z.enum(CAPTION_OUT_ANIM_IDS);
export const CaptionOutlineSchema = z.enum(['none', 'thin', 'normal', 'thick']);
export const CaptionBoxSchema = z.enum(['none', 'dark', 'light', 'yellow']);

export const STYLE_RESET_LOOK_KEYS = [
  'font',
  'anim',
  'animOut',
  'animSpeed',
  'outline',
  'box',
] as const;

export type StyleResetLookKey = (typeof STYLE_RESET_LOOK_KEYS)[number];

export const CaptionLookSchema = z
  .object({
    font: CaptionFontSchema.optional(),
    anim: CaptionAnimSchema.optional(),
    animOut: CaptionAnimOutSchema.optional(),
    animSpeed: FiniteNum.min(CAPTION_ANIM_SPEED_MIN).max(CAPTION_ANIM_SPEED_MAX).optional(),
    outline: CaptionOutlineSchema.optional(),
    box: CaptionBoxSchema.optional(),
    dx: FiniteNum.min(-0.45).max(0.45).optional(),
    dy: FiniteNum.min(-0.45).max(0.45).optional(),
    zoom: FiniteNum.min(0.5).max(2.0).optional(),
    rotate: FiniteNum.min(-180).max(180).optional(),
  })
  .strict();

export const CaptionLookBeforeStyleSchema = z
  .object({
    font: CaptionFontSchema.optional(),
    anim: CaptionAnimSchema.optional(),
    animOut: CaptionAnimOutSchema.optional(),
    animSpeed: FiniteNum.min(CAPTION_ANIM_SPEED_MIN).max(CAPTION_ANIM_SPEED_MAX).optional(),
    outline: CaptionOutlineSchema.optional(),
    box: CaptionBoxSchema.optional(),
  })
  .strict();

export const CaptionsSchema = z
  .object({
    mode: z.enum(['none', 'words']),
    words: z.array(CaptionWordSchema).max(ENGINE_LIMITS.captionWords).optional(),
    stylePreset: z.string().min(1).max(48).optional(),
    look: CaptionLookSchema.optional(),
    lookBeforeStyle: CaptionLookBeforeStyleSchema.optional(),
    phraseStyle: CaptionPhraseStyleSchema.optional(),
  })
  .strict();

export const VoiceTrackSchema = z
  .object({
    assetId: z.string().min(1).max(64),
    gain: FiniteNum.min(0).max(SPEC_BOUNDS.voiceGainMax),
    offsetSec: FiniteNum.min(-10).max(SPEC_BOUNDS.totalDurMax),
    fadeInSec: FiniteNum.min(0).max(SPEC_BOUNDS.voiceFadeMax).optional(),
    fadeOutSec: FiniteNum.min(0).max(SPEC_BOUNDS.voiceFadeMax).optional(),
  })
  .strict();

// Hard product rule: ONLY one optional voice track. No music, no sfx.
export const AudioSchema = z
  .object({
    voice: VoiceTrackSchema.optional(),
  })
  .strict();

export const AssetRefSchema = z
  .object({
    kind: z.enum(['voice', 'image']),
    mime: z.string().min(3).max(80),
    bytes: FiniteNum.int().min(0).max(200_000_000),
    durationSec: FiniteNum.min(0).max(3600).optional(),
    width: FiniteNum.int().min(1).max(8192).optional(),
    height: FiniteNum.int().min(1).max(8192).optional(),
  })
  .strict();

export const MetaSchema = z
  .object({
    id: z.string().min(1).max(64),
    title: z.string().min(1).max(60),
    aspect: z.literal('9:16'),
    width: z.literal(1080),
    height: z.literal(1920),
    fps: z.union([z.literal(24), z.literal(30)]),
    durationSec: FiniteNum.min(SPEC_BOUNDS.totalDurMin).max(SPEC_BOUNDS.totalDurMax),
    seed: FiniteNum.int().min(-2_147_483_648).max(2_147_483_647),
    planRef: z.string().min(1).max(64).optional(),
  })
  .strict();

export const PaletteSchema = z
  .object({
    bg: HexSchema,
    colors: z.array(HexSchema).max(8),
  })
  .strict();

export const EditClipKeySchema = z
  .object({
    t: FiniteNum.min(0).max(SPEC_BOUNDS.sceneDurMax),
    zoom: FiniteNum.min(SPEC_BOUNDS.clipZoomMin).max(SPEC_BOUNDS.clipZoomMax),
    x: FiniteNum.min(-SPEC_BOUNDS.clipOffsetMax).max(SPEC_BOUNDS.clipOffsetMax),
    y: FiniteNum.min(-SPEC_BOUNDS.clipOffsetMax).max(SPEC_BOUNDS.clipOffsetMax),
  })
  .strict();

export const EditClipSchema = z
  .object({
    id: z.string().min(1).max(64),
    sceneId: z.string().min(1).max(64),
    in: FiniteNum.min(0).max(SPEC_BOUNDS.sceneDurMax),
    out: FiniteNum.min(0).max(SPEC_BOUNDS.sceneDurMax),
    speed: FiniteNum.min(SPEC_BOUNDS.speedMin).max(SPEC_BOUNDS.speedMax).optional(),
    transition: TransitionInSchema.optional(),
    keys: z.array(EditClipKeySchema).max(ENGINE_LIMITS.keysPerClip).optional(),
  })
  .strict();

export const EditVoiceClipSchema = z
  .object({
    id: z.string().min(1).max(64),
    in: FiniteNum.min(0).max(3600),
    out: FiniteNum.min(0).max(3600),
    at: FiniteNum.min(0).max(3600),
    lane: z.union([z.literal(0), z.literal(1)]).optional(),
    speed: FiniteNum.min(SPEC_BOUNDS.speedMin).max(SPEC_BOUNDS.speedMax).optional(),
    changePitch: z.boolean().optional(),
    gain: FiniteNum.min(0).max(SPEC_BOUNDS.voiceGainMax).optional(),
    fadeInSec: FiniteNum.min(0).max(SPEC_BOUNDS.voiceFadeMax).optional(),
    fadeOutSec: FiniteNum.min(0).max(SPEC_BOUNDS.voiceFadeMax).optional(),
  })
  .strict();

export const EditSpeedBaselineClipSchema = z
  .object({
    id: z.string().min(1).max(64),
    speed: FiniteNum.min(SPEC_BOUNDS.speedMin).max(SPEC_BOUNDS.speedMax).optional(),
  })
  .strict();

export const EditSpeedBaselineVoiceClipSchema = z
  .object({
    id: z.string().min(1).max(64),
    at: FiniteNum.min(0).max(3600),
    speed: FiniteNum.min(SPEC_BOUNDS.speedMin).max(SPEC_BOUNDS.speedMax).optional(),
    changePitch: z.boolean().optional(),
  })
  .strict();

export const EditSpeedBaselineWordSchema = z
  .object({
    t0: FiniteNum.min(0).max(SPEC_BOUNDS.editedTotalDurMax),
    t1: FiniteNum.min(0).max(SPEC_BOUNDS.editedTotalDurMax),
  })
  .strict();

export const EditSpeedBaselineSchema = z
  .object({
    clips: z.array(EditSpeedBaselineClipSchema).max(ENGINE_LIMITS.editClips).optional(),
    voiceClips: z.array(EditSpeedBaselineVoiceClipSchema).max(ENGINE_LIMITS.voiceClips).optional(),
    captions: z.array(EditSpeedBaselineWordSchema).max(ENGINE_LIMITS.captionWords).optional(),
    voiceOffsetSec: FiniteNum.min(-10).max(SPEC_BOUNDS.totalDurMax).optional(),
  })
  .strict();

export const EditSchema = z
  .object({
    clips: z.array(EditClipSchema).max(ENGINE_LIMITS.editClips).optional(),
    voiceClips: z.array(EditVoiceClipSchema).max(ENGINE_LIMITS.voiceClips).optional(),
    globalSpeed: FiniteNum.min(SPEC_BOUNDS.speedMin).max(SPEC_BOUNDS.speedMax).optional(),
    speedBaseline: EditSpeedBaselineSchema.optional(),
  })
  .strict();

export const VideoSpecSchema = z
  .object({
    v: z.literal(ENGINE_SPEC_VERSION),
    meta: MetaSchema,
    palette: PaletteSchema,
    scenes: z.array(SceneSchema).min(1).max(ENGINE_LIMITS.scenes),
    captions: CaptionsSchema,
    audio: AudioSchema,
    assets: z.record(z.string().min(1).max(64), AssetRefSchema).optional(),
    edit: EditSchema.optional(),
  })
  .strict()
  .superRefine((spec, ctx) => {
    let totalNodes = 0;
    for (let i = 0; i < spec.scenes.length; i += 1) {
      totalNodes += countNodesAndMaxDepth(spec.scenes[i].nodes, 1).count;
    }
    if (totalNodes > ENGINE_LIMITS.totalNodes) {
      ctx.addIssue({
        code: 'custom',
        path: ['scenes'],
        message: `Total nodes (${totalNodes}) exceed limit (${ENGINE_LIMITS.totalNodes})`,
      });
    }
  });

export type Ease = z.infer<typeof EaseSchema>;
export type NumAnim = z.infer<typeof NumAnimSchema>;
export type Vec3Anim = z.infer<typeof Vec3AnimSchema>;
export type ScaleAnim = z.infer<typeof ScaleAnimSchema>;
export type Behavior = z.infer<typeof BehaviorSchema>;
export type EffectUse = z.infer<typeof EffectUseSchema>;
export type Camera = z.infer<typeof CameraSchema>;
export type TransitionIn = z.infer<typeof TransitionInSchema>;
export type Background = z.infer<typeof BackgroundSchema>;
export type Scene = z.infer<typeof SceneSchema>;
export type CaptionWord = z.infer<typeof CaptionWordSchema>;
export type CaptionFont = z.infer<typeof CaptionFontSchema>;
export type CaptionAnim = z.infer<typeof CaptionAnimSchema>;
export type CaptionAnimOut = z.infer<typeof CaptionAnimOutSchema>;
export type CaptionOutline = z.infer<typeof CaptionOutlineSchema>;
export type CaptionBox = z.infer<typeof CaptionBoxSchema>;
export type CaptionLook = z.infer<typeof CaptionLookSchema>;
export type CaptionLookBeforeStyle = z.infer<typeof CaptionLookBeforeStyleSchema>;
export type Captions = z.infer<typeof CaptionsSchema>;

export function extractStyleResetLookKeys(
  look?: CaptionLook
): CaptionLookBeforeStyle {
  if (!look) return {};
  const out: CaptionLookBeforeStyle = {};
  if (look.font !== undefined) out.font = look.font;
  if (look.anim !== undefined) out.anim = look.anim;
  if (look.animOut !== undefined) out.animOut = look.animOut;
  if (look.animSpeed !== undefined) out.animSpeed = look.animSpeed;
  if (look.outline !== undefined) out.outline = look.outline;
  if (look.box !== undefined) out.box = look.box;
  return out;
}

export function hasAnyStyleResetLookKeys(look?: CaptionLook): boolean {
  if (!look) return false;
  return (
    look.font !== undefined ||
    look.anim !== undefined ||
    look.animOut !== undefined ||
    look.animSpeed !== undefined ||
    look.outline !== undefined ||
    look.box !== undefined
  );
}

export function stripStyleResetLookKeys(look?: CaptionLook): CaptionLook | undefined {
  if (!look) return undefined;
  const out: CaptionLook = {};
  if (look.dx !== undefined) out.dx = look.dx;
  if (look.dy !== undefined) out.dy = look.dy;
  if (look.zoom !== undefined) out.zoom = look.zoom;
  if (look.rotate !== undefined) out.rotate = look.rotate;
  return Object.keys(out).length > 0 ? out : undefined;
}

export function applySavedStyleLookKeys(
  look: CaptionLook | undefined,
  saved: CaptionLookBeforeStyle | undefined
): CaptionLook | undefined {
  const out: CaptionLook = {
    ...(saved?.font !== undefined ? { font: saved.font } : {}),
    ...(saved?.anim !== undefined ? { anim: saved.anim } : {}),
    ...(saved?.animOut !== undefined ? { animOut: saved.animOut } : {}),
    ...(saved?.animSpeed !== undefined ? { animSpeed: saved.animSpeed } : {}),
    ...(saved?.outline !== undefined ? { outline: saved.outline } : {}),
    ...(saved?.box !== undefined ? { box: saved.box } : {}),
    ...(look?.dx !== undefined ? { dx: look.dx } : {}),
    ...(look?.dy !== undefined ? { dy: look.dy } : {}),
    ...(look?.zoom !== undefined ? { zoom: look.zoom } : {}),
    ...(look?.rotate !== undefined ? { rotate: look.rotate } : {}),
  };
  return Object.keys(out).length > 0 ? out : undefined;
}
export type VoiceTrack = z.infer<typeof VoiceTrackSchema>;
export type AudioSpec = z.infer<typeof AudioSchema>;
export type AssetRef = z.infer<typeof AssetRefSchema>;
export type SpecMeta = z.infer<typeof MetaSchema>;
export type SpecPalette = z.infer<typeof PaletteSchema>;
export type EditClipKey = z.infer<typeof EditClipKeySchema>;
export type EditClip = z.infer<typeof EditClipSchema>;
export type EditVoiceClip = z.infer<typeof EditVoiceClipSchema>;
export type EditSpeedBaseline = z.infer<typeof EditSpeedBaselineSchema>;
export type EditSpec = z.infer<typeof EditSchema>;
export type VideoSpec = z.infer<typeof VideoSpecSchema>;
