// Pure TypeScript + Canvas2D 2D Character Rig Engine (worker-safe, deterministic, zero per-frame allocations)

export type CharacterAge = 'child' | 'adult' | 'elder';
export type CharacterGender = 'male' | 'female';
export type CharacterHair = 'short' | 'long' | 'bun' | 'curly' | 'bald';
export type CharacterHairColor = 'black' | 'brown' | 'gray' | 'white' | 'red' | 'blonde';
export type CharacterBeard = 'none' | 'short' | 'full';
export type CharacterHeadwear = 'none' | 'cap' | 'turban' | 'scarf' | 'hat';
export type CharacterOutfit = 'tunic' | 'shirt' | 'dress' | 'robe' | 'suit';

export const CHARACTER_POSES = [
  'idle',
  'talk',
  'point',
  'think',
  'wave',
  'walk',
  'sit',
  'shrug',
  'surprised',
  'cheer',
] as const;
export type CharacterPose = (typeof CHARACTER_POSES)[number];

export const CHARACTER_EXPRESSIONS = [
  'neutral',
  'happy',
  'sad',
  'surprised',
  'angry',
  'worried',
] as const;
export type CharacterExpression = (typeof CHARACTER_EXPRESSIONS)[number];

export interface CharacterSpec {
  id?: string;
  name?: string;
  age: CharacterAge;
  gender: CharacterGender;
  skin: 1 | 2 | 3 | 4 | 5 | 6;
  hair: CharacterHair;
  hairColor: CharacterHairColor;
  beard: CharacterBeard;
  headwear: CharacterHeadwear;
  outfit: CharacterOutfit;
  topColor: string;
  bottomColor: string;
}

export interface CharacterPoseKeyframe {
  t: number;
  pose: CharacterPose;
  expression?: CharacterExpression;
}

export interface DrawCharacterOptions {
  cast: CharacterSpec;
  pose?: CharacterPose;
  expression?: CharacterExpression;
  poseTimeline?: CharacterPoseKeyframe[];
  speak?: [number, number][];
  facing?: 'left' | 'right';
  localTime: number;
  heightPx: number;
  anchor?: 'bottomCenter' | 'center';
  outline?: boolean;
  outlineColor?: string;
  lowEndMode?: boolean;
  seedKey?: string;
}

// Skin tone pairs [base, flatShadow]
const SKIN_TONES: Record<1 | 2 | 3 | 4 | 5 | 6, readonly [string, string]> = {
  1: ['#FDE2D2', '#EBC1AA'],
  2: ['#F3C9A8', '#DBA882'],
  3: ['#DEA87D', '#C2895E'],
  4: ['#BA7E53', '#9A633C'],
  5: ['#8C583A', '#6D4128'],
  6: ['#5C3826', '#43271A'],
};

const HAIR_COLORS: Record<CharacterHairColor, readonly [string, string]> = {
  black: ['#1E2028', '#111218'],
  brown: ['#5C3A28', '#42281A'],
  gray: ['#858B99', '#646A78'],
  white: ['#EBEFF5', '#C7CEDB'],
  red: ['#A8432A', '#7E2E1B'],
  blonde: ['#D9AC54', '#B58937'],
};

const DEFAULT_OUTFIT_COLORS: readonly [string, string][] = [
  ['#D94E41', '#2B3A55'],
  ['#2A7B76', '#3B2F2F'],
  ['#E09F3E', '#264653'],
  ['#4B6CB7', '#2D3142'],
];

export const DEFAULT_SAMPLE_CAST: CharacterSpec[] = [
  {
    id: 'c_child',
    name: 'রাহুল',
    age: 'child',
    gender: 'male',
    skin: 3,
    hair: 'curly',
    hairColor: 'black',
    beard: 'none',
    headwear: 'cap',
    outfit: 'shirt',
    topColor: '#E07A3F',
    bottomColor: '#2B4C7E',
  },
  {
    id: 'c_adult_m',
    name: 'করিম',
    age: 'adult',
    gender: 'male',
    skin: 4,
    hair: 'short',
    hairColor: 'black',
    beard: 'short',
    headwear: 'none',
    outfit: 'tunic',
    topColor: '#2A7B76',
    bottomColor: '#374151',
  },
  {
    id: 'c_adult_f',
    name: 'সারা',
    age: 'adult',
    gender: 'female',
    skin: 2,
    hair: 'long',
    hairColor: 'brown',
    beard: 'none',
    headwear: 'scarf',
    outfit: 'dress',
    topColor: '#C84B5B',
    bottomColor: '#8B2E3C',
  },
  {
    id: 'c_elder_m',
    name: 'দাদু',
    age: 'elder',
    gender: 'male',
    skin: 3,
    hair: 'bald',
    hairColor: 'white',
    beard: 'full',
    headwear: 'none',
    outfit: 'robe',
    topColor: '#4B5563',
    bottomColor: '#374151',
  },
  {
    id: 'c_elder_f',
    name: 'নানি',
    age: 'elder',
    gender: 'female',
    skin: 3,
    hair: 'bun',
    hairColor: 'gray',
    beard: 'none',
    headwear: 'none',
    outfit: 'dress',
    topColor: '#6D597A',
    bottomColor: '#4A3B55',
  },
  {
    id: 'c_turban',
    name: 'হাকিম',
    age: 'adult',
    gender: 'male',
    skin: 4,
    hair: 'short',
    hairColor: 'black',
    beard: 'full',
    headwear: 'turban',
    outfit: 'robe',
    topColor: '#B85D3B',
    bottomColor: '#2E2522',
  },
];

function hashStr(s: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

const shadeCache = new Map<string, string>();

function shadeHex(hex: string, factor: number): string {
  const key = `${hex}:${factor.toFixed(2)}`;
  const cached = shadeCache.get(key);
  if (cached) return cached;

  const clean = hex.trim().replace('#', '');
  let r = 90;
  let g = 100;
  let b = 120;
  if (clean.length === 3) {
    r = parseInt(clean[0] + clean[0], 16);
    g = parseInt(clean[1] + clean[1], 16);
    b = parseInt(clean[2] + clean[2], 16);
  } else if (clean.length >= 6) {
    r = parseInt(clean.slice(0, 2), 16);
    g = parseInt(clean.slice(2, 4), 16);
    b = parseInt(clean.slice(4, 6), 16);
  }
  if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) {
    return hex;
  }

  const adj = (c: number) =>
    factor < 0
      ? Math.max(0, Math.round(c * (1 + factor)))
      : Math.min(255, Math.round(c + (255 - c) * factor));

  const out = `rgb(${adj(r)}, ${adj(g)}, ${adj(b)})`;
  if (shadeCache.size > 200) shadeCache.clear();
  shadeCache.set(key, out);
  return out;
}

function isValidColorStr(c: unknown): c is string {
  if (typeof c !== 'string') return false;
  const t = c.trim();
  return /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(t);
}

export function sanitizeCharacterSpec(
  raw: unknown,
  index = 0,
  fallbackTop?: string,
  fallbackBottom?: string
): CharacterSpec {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const presetColors = DEFAULT_OUTFIT_COLORS[index % DEFAULT_OUTFIT_COLORS.length];

  const age: CharacterAge =
    obj.age === 'child' || obj.age === 'elder' || obj.age === 'adult' ? obj.age : 'adult';
  const gender: CharacterGender = obj.gender === 'female' ? 'female' : 'male';
  const skinNum = Number(obj.skin);
  const skin: 1 | 2 | 3 | 4 | 5 | 6 =
    Number.isInteger(skinNum) && skinNum >= 1 && skinNum <= 6
      ? (skinNum as 1 | 2 | 3 | 4 | 5 | 6)
      : 3;

  const hair: CharacterHair =
    obj.hair === 'long' ||
    obj.hair === 'bun' ||
    obj.hair === 'curly' ||
    obj.hair === 'bald' ||
    obj.hair === 'short'
      ? obj.hair
      : gender === 'female'
        ? 'long'
        : 'short';

  const hairColor: CharacterHairColor =
    obj.hairColor === 'black' ||
    obj.hairColor === 'brown' ||
    obj.hairColor === 'gray' ||
    obj.hairColor === 'white' ||
    obj.hairColor === 'red' ||
    obj.hairColor === 'blonde'
      ? obj.hairColor
      : age === 'elder'
        ? 'gray'
        : 'black';

  const beard: CharacterBeard =
    gender === 'female' || age === 'child'
      ? 'none'
      : obj.beard === 'short' || obj.beard === 'full'
        ? obj.beard
        : 'none';

  const headwear: CharacterHeadwear =
    obj.headwear === 'cap' ||
    obj.headwear === 'turban' ||
    obj.headwear === 'scarf' ||
    obj.headwear === 'hat' ||
    obj.headwear === 'none'
      ? obj.headwear
      : 'none';

  const outfit: CharacterOutfit =
    obj.outfit === 'tunic' ||
    obj.outfit === 'shirt' ||
    obj.outfit === 'dress' ||
    obj.outfit === 'robe' ||
    obj.outfit === 'suit'
      ? obj.outfit
      : gender === 'female'
        ? 'dress'
        : 'tunic';

  const topColor = isValidColorStr(obj.topColor)
    ? obj.topColor.trim()
    : fallbackTop || presetColors[0];
  const bottomColor = isValidColorStr(obj.bottomColor)
    ? obj.bottomColor.trim()
    : fallbackBottom || presetColors[1];

  return {
    id: typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim().slice(0, 32) : `char_${index + 1}`,
    name: typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim().slice(0, 28) : undefined,
    age,
    gender,
    skin,
    hair,
    hairColor,
    beard,
    headwear,
    outfit,
    topColor,
    bottomColor,
  };
}

// ============================================================================
// FK JOINT ANGLES (radians; 0 = straight down (+Y), + = forward (+X), - = back (-X))
// ============================================================================

interface PoseAngles {
  shBack: number;
  elBack: number;
  shFront: number;
  elFront: number;
  hipBack: number;
  knBack: number;
  hipFront: number;
  knFront: number;
  torsoLean: number;
  headTilt: number;
  crouchY: number;
}

const POSE_TABLE: Record<CharacterPose, PoseAngles> = {
  idle: {
    shBack: 0.14,
    elBack: 0.16,
    shFront: -0.14,
    elFront: 0.22,
    hipBack: 0.06,
    knBack: -0.04,
    hipFront: -0.06,
    knFront: 0.04,
    torsoLean: 0,
    headTilt: 0,
    crouchY: 0,
  },
  talk: {
    shBack: 0.18,
    elBack: 0.28,
    shFront: -0.45,
    elFront: -0.95,
    hipBack: 0.06,
    knBack: -0.04,
    hipFront: -0.08,
    knFront: 0.04,
    torsoLean: 0.04,
    headTilt: -0.04,
    crouchY: 0,
  },
  point: {
    shBack: -0.1,
    elBack: 0.2,
    shFront: -1.38,
    elFront: -0.08,
    hipBack: 0.08,
    knBack: -0.04,
    hipFront: -0.1,
    knFront: 0.04,
    torsoLean: 0.06,
    headTilt: 0.02,
    crouchY: 0,
  },
  think: {
    shBack: 0.28,
    elBack: -1.15,
    shFront: -0.58,
    elFront: -1.85,
    hipBack: 0.05,
    knBack: -0.02,
    hipFront: -0.07,
    knFront: 0.04,
    torsoLean: -0.03,
    headTilt: -0.12,
    crouchY: 0,
  },
  wave: {
    shBack: 0.15,
    elBack: 0.2,
    shFront: -2.45,
    elFront: -0.55,
    hipBack: 0.06,
    knBack: -0.04,
    hipFront: -0.08,
    knFront: 0.04,
    torsoLean: -0.03,
    headTilt: 0.06,
    crouchY: 0,
  },
  walk: {
    shBack: 0.42,
    elBack: -0.25,
    shFront: -0.42,
    elFront: -0.35,
    hipBack: -0.34,
    knBack: 0.28,
    hipFront: 0.34,
    knFront: 0.12,
    torsoLean: 0.06,
    headTilt: -0.02,
    crouchY: 0,
  },
  sit: {
    shBack: 0.2,
    elBack: -0.75,
    shFront: -0.22,
    elFront: -0.78,
    hipBack: -1.28,
    knBack: 1.32,
    hipFront: -1.18,
    knFront: 1.24,
    torsoLean: -0.04,
    headTilt: 0.02,
    crouchY: 16,
  },
  shrug: {
    shBack: 0.55,
    elBack: 1.35,
    shFront: -0.55,
    elFront: -1.35,
    hipBack: 0.08,
    knBack: -0.03,
    hipFront: -0.08,
    knFront: 0.03,
    torsoLean: 0,
    headTilt: 0.1,
    crouchY: 1.5,
  },
  surprised: {
    shBack: 1.35,
    elBack: 0.55,
    shFront: -1.35,
    elFront: -0.55,
    hipBack: 0.12,
    knBack: 0.08,
    hipFront: -0.14,
    knFront: 0.08,
    torsoLean: -0.09,
    headTilt: -0.08,
    crouchY: 2.5,
  },
  cheer: {
    shBack: 2.55,
    elBack: 0.32,
    shFront: -2.55,
    elFront: -0.32,
    hipBack: 0.1,
    knBack: -0.04,
    hipFront: -0.1,
    knFront: 0.04,
    torsoLean: -0.04,
    headTilt: -0.08,
    crouchY: -2,
  },
};

// Reusable scratch struct for zero per-frame allocations
const _poseScratch: PoseAngles = {
  shBack: 0,
  elBack: 0,
  shFront: 0,
  elFront: 0,
  hipBack: 0,
  knBack: 0,
  hipFront: 0,
  knFront: 0,
  torsoLean: 0,
  headTilt: 0,
  crouchY: 0,
};

function easeInOutCubic(t: number): number {
  const x = t < 0 ? 0 : t > 1 ? 1 : t;
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function computeBlendedPose(
  basePose: CharacterPose,
  baseExpr: CharacterExpression,
  timeline: CharacterPoseKeyframe[] | undefined,
  localTime: number
): CharacterExpression {
  const BLEND_SEC = 0.35;
  let activePose: CharacterPose = basePose;
  let prevPose: CharacterPose = basePose;
  let activeExpr: CharacterExpression = baseExpr;
  let blend = 1;

  if (timeline && timeline.length > 0) {
    // Timeline is assumed chronological (small array <= 6 entries)
    let curIdx = -1;
    for (let i = 0; i < timeline.length; i++) {
      if (localTime >= timeline[i].t) {
        curIdx = i;
      } else {
        break;
      }
    }
    if (curIdx >= 0) {
      const cur = timeline[curIdx];
      activePose = cur.pose;
      activeExpr = cur.expression ?? baseExpr;
      prevPose = curIdx > 0 ? timeline[curIdx - 1].pose : basePose;
      const dt = localTime - cur.t;
      blend = dt < BLEND_SEC ? easeInOutCubic(dt / BLEND_SEC) : 1;
    }
  }

  const from = POSE_TABLE[prevPose] ?? POSE_TABLE.idle;
  const to = POSE_TABLE[activePose] ?? POSE_TABLE.idle;

  _poseScratch.shBack = lerp(from.shBack, to.shBack, blend);
  _poseScratch.elBack = lerp(from.elBack, to.elBack, blend);
  _poseScratch.shFront = lerp(from.shFront, to.shFront, blend);
  _poseScratch.elFront = lerp(from.elFront, to.elFront, blend);
  _poseScratch.hipBack = lerp(from.hipBack, to.hipBack, blend);
  _poseScratch.knBack = lerp(from.knBack, to.knBack, blend);
  _poseScratch.hipFront = lerp(from.hipFront, to.hipFront, blend);
  _poseScratch.knFront = lerp(from.knFront, to.knFront, blend);
  _poseScratch.torsoLean = lerp(from.torsoLean, to.torsoLean, blend);
  _poseScratch.headTilt = lerp(from.headTilt, to.headTilt, blend);
  _poseScratch.crouchY = lerp(from.crouchY, to.crouchY, blend);

  // Overlay procedural rhythmic motion for walk / wave / talk / cheer
  const walkBlend =
    activePose === 'walk' ? blend : prevPose === 'walk' ? 1 - blend : 0;
  if (walkBlend > 0.01) {
    const cyc = localTime * 7.2;
    const s = Math.sin(cyc);
    const c = Math.cos(cyc);
    _poseScratch.hipFront += s * 0.42 * walkBlend;
    _poseScratch.hipBack -= s * 0.42 * walkBlend;
    _poseScratch.knFront += Math.max(0, -c) * 0.48 * walkBlend;
    _poseScratch.knBack += Math.max(0, c) * 0.48 * walkBlend;
    _poseScratch.shFront -= s * 0.38 * walkBlend;
    _poseScratch.shBack += s * 0.38 * walkBlend;
    _poseScratch.crouchY -= Math.abs(s) * 2.4 * walkBlend;
  }

  if (activePose === 'wave') {
    _poseScratch.elFront += Math.sin(localTime * 8.5) * 0.32 * blend;
    _poseScratch.shFront += Math.sin(localTime * 8.5) * 0.08 * blend;
  }

  if (activePose === 'talk') {
    _poseScratch.elFront += Math.sin(localTime * 5.2) * 0.16 * blend;
    _poseScratch.shFront += Math.cos(localTime * 3.4) * 0.06 * blend;
  }

  if (activePose === 'cheer') {
    _poseScratch.crouchY -= Math.abs(Math.sin(localTime * 6)) * 2.2 * blend;
  }

  return activeExpr;
}

export function getCharacterHeadYOffsetRatio(age: CharacterAge): number {
  if (age === 'child') return -0.78;
  if (age === 'elder') return -0.80;
  return -0.83;
}

type AnyCtx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

function roundedRect(ctx: AnyCtx, x: number, y: number, w: number, h: number, r: number) {
  const rad = Math.min(Math.max(0, r), Math.abs(w) / 2, Math.abs(h) / 2);
  ctx.beginPath();
  if (typeof ctx.roundRect === 'function') {
    ctx.roundRect(x, y, w, h, rad);
  } else {
    ctx.moveTo(x + rad, y);
    ctx.lineTo(x + w - rad, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
    ctx.lineTo(x + w, y + h - rad);
    ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
    ctx.lineTo(x + rad, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
    ctx.lineTo(x, y + rad);
    ctx.quadraticCurveTo(x, y, x + rad, y);
    ctx.closePath();
  }
}

function drawLimbCapsule(
  ctx: AnyCtx,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  width: number,
  color: string,
  outline: boolean,
  outlineColor: string,
  outlineW: number
) {
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  ctx.lineTo(x2, y2);

  if (outline) {
    ctx.strokeStyle = outlineColor;
    ctx.lineWidth = width + outlineW * 2;
    ctx.stroke();
  }
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
}

export function drawCharacter(ctx: AnyCtx, opts: DrawCharacterOptions): void {
  const {
    cast,
    pose = 'idle',
    expression = 'neutral',
    poseTimeline,
    speak,
    facing = 'right',
    localTime,
    heightPx,
    anchor = 'bottomCenter',
    outline = false,
    outlineColor = '#1C1917',
    lowEndMode = false,
    seedKey,
  } = opts;

  if (heightPx <= 4) return;

  const activeExpr = computeBlendedPose(pose, expression, poseTimeline, localTime);

  const skinPair = SKIN_TONES[cast.skin] ?? SKIN_TONES[3];
  const skinBase = skinPair[0];
  const skinShadow = skinPair[1];
  const hairPair = HAIR_COLORS[cast.hairColor] ?? HAIR_COLORS.black;
  const hairBase = hairPair[0];
  const hairShadow = hairPair[1];
  const topBase = cast.topColor;
  const topShadow = shadeHex(topBase, -0.18);
  const bottomBase = cast.bottomColor;
  const bottomShadow = shadeHex(bottomBase, -0.2);

  // Determine age proportions (in 100-unit rig coordinates where feet are at y=0)
  const ageScale = cast.age === 'child' ? 0.78 : cast.age === 'elder' ? 0.94 : 1.0;
  const unitScale = (heightPx * ageScale) / 100;
  const outlineW = 1.8;

  // Deterministic character seed for blink phase
  const charSeed = hashStr(seedKey || cast.id || cast.name || `${cast.skin}:${cast.outfit}:${cast.topColor}`);
  const blinkOffset = (charSeed % 29) * 0.11;
  const blinkCycle = (localTime + blinkOffset) % 3.2;
  const isBlinking = blinkCycle > 3.04;

  // Speaking mouth window check
  let isSpeaking = false;
  if (speak && speak.length > 0) {
    for (let i = 0; i < speak.length; i++) {
      if (localTime >= speak[i][0] && localTime <= speak[i][1]) {
        isSpeaking = true;
        break;
      }
    }
  } else if (pose === 'talk') {
    isSpeaking = true;
  }

  // Idle breathing sine
  const breath = Math.sin(localTime * 2.2 + (charSeed % 17) * 0.3);
  const torsoBreathScaleX = 1 + breath * 0.015;
  const torsoBreathScaleY = 1 - breath * 0.012;

  // Rig dimensions in 100-unit local space
  const headR = cast.age === 'child' ? 14.5 : 12.6;
  const torsoH = cast.age === 'child' ? 27 : 30;
  const torsoW = cast.gender === 'female' ? 18 : 20.5;
  const upperArmL = 13.5;
  const foreArmL = 12.5;
  const thighL = 17.5;
  const shinL = 17.0;

  const elderStoop = cast.age === 'elder' ? 0.08 : 0;
  const lean = _poseScratch.torsoLean + elderStoop;
  const crouch = _poseScratch.crouchY;

  // Anchor coordinates in local 100-unit space (feet at y = 0, head top around y = -98)
  const hipCenterX = 0;
  const hipCenterY = -34.5 + crouch;
  const shoulderCenterX = hipCenterX + Math.sin(lean) * torsoH;
  const shoulderCenterY = hipCenterY - Math.cos(lean) * torsoH;
  const neckTopX = shoulderCenterX + Math.sin(lean) * 5.5;
  const neckTopY = shoulderCenterY - Math.cos(lean) * 5.5;
  const headCenterX = neckTopX + Math.sin(lean + _poseScratch.headTilt) * (headR * 0.85);
  const headCenterY = neckTopY - Math.cos(lean + _poseScratch.headTilt) * (headR * 0.85);

  // FK joint positions (using local scalar variables — zero heap allocations)
  const shBackX = shoulderCenterX - torsoW * 0.36;
  const shBackY = shoulderCenterY + 3.5;
  const elBackX = shBackX + Math.sin(_poseScratch.shBack) * upperArmL;
  const elBackY = shBackY + Math.cos(_poseScratch.shBack) * upperArmL;
  const hdBackX = elBackX + Math.sin(_poseScratch.shBack + _poseScratch.elBack) * foreArmL;
  const hdBackY = elBackY + Math.cos(_poseScratch.shBack + _poseScratch.elBack) * foreArmL;

  const shFrontX = shoulderCenterX + torsoW * 0.36;
  const shFrontY = shoulderCenterY + 3.5;
  const elFrontX = shFrontX - Math.sin(_poseScratch.shFront) * upperArmL;
  const elFrontY = shFrontY + Math.cos(_poseScratch.shFront) * upperArmL;
  const hdFrontX = elFrontX - Math.sin(_poseScratch.shFront + _poseScratch.elFront) * foreArmL;
  const hdFrontY = elFrontY + Math.cos(_poseScratch.shFront + _poseScratch.elFront) * foreArmL;

  const hipBackX = hipCenterX - torsoW * 0.22;
  const hipBackY = hipCenterY + 1;
  const knBackX = hipBackX + Math.sin(_poseScratch.hipBack) * thighL;
  const knBackY = hipBackY + Math.cos(_poseScratch.hipBack) * thighL;
  const ftBackX = knBackX + Math.sin(_poseScratch.hipBack + _poseScratch.knBack) * shinL;
  const ftBackY = knBackY + Math.cos(_poseScratch.hipBack + _poseScratch.knBack) * shinL;

  const hipFrontX = hipCenterX + torsoW * 0.22;
  const hipFrontY = hipCenterY + 1;
  const knFrontX = hipFrontX + Math.sin(_poseScratch.hipFront) * thighL;
  const knFrontY = hipFrontY + Math.cos(_poseScratch.hipFront) * thighL;
  const ftFrontX = knFrontX + Math.sin(_poseScratch.hipFront + _poseScratch.knFront) * shinL;
  const ftFrontY = knFrontY + Math.cos(_poseScratch.hipFront + _poseScratch.knFront) * shinL;

  ctx.save();
  if (anchor === 'center') {
    ctx.translate(0, heightPx * ageScale * 0.49);
  }
  if (facing === 'left') {
    ctx.scale(-1, 1);
  }
  ctx.scale(unitScale, unitScale);

  // 1. GROUND SHADOW ELLIPSE
  ctx.fillStyle = lowEndMode ? 'rgba(0, 0, 0, 0.16)' : 'rgba(0, 0, 0, 0.22)';
  ctx.beginPath();
  ctx.ellipse(0, 1.5, 19, 4.2, 0, 0, Math.PI * 2);
  ctx.fill();

  // 2. BACK ARM
  const sleeveColorBack = cast.outfit === 'robe' || cast.outfit === 'suit' ? topShadow : topShadow;
  drawLimbCapsule(
    ctx,
    shBackX,
    shBackY,
    elBackX,
    elBackY,
    hdBackX,
    hdBackY,
    5.4,
    skinShadow,
    outline,
    outlineColor,
    outlineW
  );
  // Short sleeve over upper arm
  drawLimbCapsule(
    ctx,
    shBackX,
    shBackY,
    lerp(shBackX, elBackX, 0.72),
    lerp(shBackY, elBackY, 0.72),
    lerp(shBackX, elBackX, 0.72),
    lerp(shBackY, elBackY, 0.72),
    6.4,
    sleeveColorBack,
    outline,
    outlineColor,
    outlineW * 0.85
  );
  // Hand dot
  ctx.fillStyle = skinShadow;
  ctx.beginPath();
  ctx.arc(hdBackX, hdBackY, 3.1, 0, Math.PI * 2);
  ctx.fill();

  // 3. LEGS (back leg then front leg)
  const legColorBack = cast.outfit === 'robe' ? topShadow : bottomShadow;
  const legColorFront = cast.outfit === 'robe' ? topBase : bottomBase;

  drawLimbCapsule(
    ctx,
    hipBackX,
    hipBackY,
    knBackX,
    knBackY,
    ftBackX,
    ftBackY,
    6.8,
    legColorBack,
    outline,
    outlineColor,
    outlineW
  );
  // Back shoe
  ctx.fillStyle = '#27272A';
  ctx.beginPath();
  ctx.ellipse(ftBackX + 2.2, ftBackY + 1, 5.2, 2.7, 0, 0, Math.PI * 2);
  ctx.fill();
  if (outline) {
    ctx.strokeStyle = outlineColor;
    ctx.lineWidth = 1.3;
    ctx.stroke();
  }

  drawLimbCapsule(
    ctx,
    hipFrontX,
    hipFrontY,
    knFrontX,
    knFrontY,
    ftFrontX,
    ftFrontY,
    7.0,
    legColorFront,
    outline,
    outlineColor,
    outlineW
  );
  // Front shoe
  ctx.fillStyle = '#18181B';
  ctx.beginPath();
  ctx.ellipse(ftFrontX + 2.4, ftFrontY + 1, 5.4, 2.8, 0, 0, Math.PI * 2);
  ctx.fill();
  if (outline) {
    ctx.strokeStyle = outlineColor;
    ctx.lineWidth = 1.3;
    ctx.stroke();
  }

  // 4. TORSO / OUTFIT
  ctx.save();
  ctx.translate(hipCenterX, hipCenterY);
  ctx.rotate(lean);
  ctx.scale(torsoBreathScaleX, torsoBreathScaleY);

  const halfW = torsoW / 2;
  if (cast.outfit === 'dress' || cast.outfit === 'robe') {
    const skirtExtra = cast.outfit === 'robe' ? 25 : 16;
    const flare = cast.outfit === 'dress' ? 5.5 : 3.5;
    ctx.beginPath();
    ctx.moveTo(-halfW + 1, -torsoH);
    ctx.quadraticCurveTo(0, -torsoH - 3, halfW - 1, -torsoH);
    ctx.lineTo(halfW + flare, skirtExtra);
    ctx.quadraticCurveTo(0, skirtExtra + 2.5, -halfW - flare, skirtExtra);
    ctx.closePath();
    ctx.fillStyle = topBase;
    ctx.fill();

    // Flat two-tone shadow strip on left/back side
    ctx.save();
    ctx.clip();
    ctx.fillStyle = topShadow;
    ctx.fillRect(-halfW - flare - 2, -torsoH - 4, halfW * 0.72 + flare, torsoH + skirtExtra + 10);
    ctx.restore();

    if (outline) {
      ctx.strokeStyle = outlineColor;
      ctx.lineWidth = outlineW;
      ctx.stroke();
    }
  } else {
    const extraBottom = cast.outfit === 'tunic' ? 8 : 2;
    roundedRect(ctx, -halfW, -torsoH, torsoW, torsoH + extraBottom, 6.5);
    ctx.fillStyle = topBase;
    ctx.fill();

    // Two-tone cel shade
    ctx.save();
    ctx.clip();
    ctx.fillStyle = topShadow;
    ctx.fillRect(-halfW - 1, -torsoH - 1, torsoW * 0.34, torsoH + extraBottom + 3);
    ctx.restore();

    if (outline) {
      ctx.strokeStyle = outlineColor;
      ctx.lineWidth = outlineW;
      ctx.stroke();
    }

    if (cast.outfit === 'suit') {
      // Collar V + tie
      ctx.fillStyle = '#F8FAFC';
      ctx.beginPath();
      ctx.moveTo(-4, -torsoH);
      ctx.lineTo(4.5, -torsoH);
      ctx.lineTo(0.8, -torsoH + 9);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = shadeHex(topBase, 0.35);
      ctx.beginPath();
      ctx.moveTo(-1, -torsoH + 3);
      ctx.lineTo(2, -torsoH + 3);
      ctx.lineTo(0.8, -torsoH + 15);
      ctx.closePath();
      ctx.fill();
    } else if (cast.outfit === 'tunic') {
      // Subtle placket line
      ctx.strokeStyle = topShadow;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(1.5, -torsoH + 1);
      ctx.lineTo(1.5, -torsoH + 11);
      ctx.stroke();
    }
  }
  ctx.restore();

  // 5. NECK
  ctx.save();
  ctx.translate(shoulderCenterX, shoulderCenterY);
  ctx.rotate(lean);
  roundedRect(ctx, -3.4, -7.5, 6.8, 9, 3);
  ctx.fillStyle = skinShadow;
  ctx.fill();
  ctx.restore();

  // 6-11. HEAD GROUP
  ctx.save();
  ctx.translate(headCenterX, headCenterY);
  ctx.rotate(lean + _poseScratch.headTilt);

  // 7a. HAIR-BACK (drawn before head so long hair / bun frames behind head)
  if (cast.hair === 'long') {
    roundedRect(ctx, -headR * 1.08, -headR * 0.45, headR * 1.6, headR * 1.95, headR * 0.55);
    ctx.fillStyle = hairShadow;
    ctx.fill();
    if (outline) {
      ctx.strokeStyle = outlineColor;
      ctx.lineWidth = outlineW * 0.85;
      ctx.stroke();
    }
  } else if (cast.hair === 'bun') {
    ctx.fillStyle = hairShadow;
    ctx.beginPath();
    ctx.arc(-headR * 0.92, -headR * 0.48, headR * 0.48, 0, Math.PI * 2);
    ctx.fill();
    if (outline) {
      ctx.strokeStyle = outlineColor;
      ctx.lineWidth = outlineW * 0.85;
      ctx.stroke();
    }
  } else if (cast.hair === 'curly') {
    ctx.fillStyle = hairShadow;
    for (let i = -2; i <= 2; i++) {
      ctx.beginPath();
      ctx.arc(i * headR * 0.42 - 1, -headR * 0.72 + Math.abs(i) * 2.1, headR * 0.48, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Ear (back-left)
  ctx.fillStyle = skinShadow;
  ctx.beginPath();
  ctx.arc(-headR * 0.88, 1.5, headR * 0.25, 0, Math.PI * 2);
  ctx.fill();

  // 6. HEAD CIRCLE
  ctx.beginPath();
  ctx.arc(0, 0, headR, 0, Math.PI * 2);
  ctx.fillStyle = skinBase;
  ctx.fill();

  // Flat shadow crescent on back side of face
  ctx.save();
  ctx.clip();
  ctx.fillStyle = skinShadow;
  ctx.beginPath();
  ctx.arc(-headR * 0.78, 0, headR * 0.92, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  if (outline) {
    ctx.beginPath();
    ctx.arc(0, 0, headR, 0, Math.PI * 2);
    ctx.strokeStyle = outlineColor;
    ctx.lineWidth = outlineW;
    ctx.stroke();
  }

  // 8. FACE (shifted slightly toward facing direction +X)
  const fOffX = headR * 0.16;
  const eyeY = -headR * 0.08;
  const eyeSep = headR * 0.34;
  const eyeLx = fOffX - eyeSep * 0.7;
  const eyeRx = fOffX + eyeSep * 1.1;

  // Cheek warmth for child/happy
  if (cast.age === 'child' || activeExpr === 'happy') {
    ctx.fillStyle = 'rgba(239, 108, 108, 0.24)';
    ctx.beginPath();
    ctx.ellipse(eyeLx - 1, headR * 0.22, headR * 0.16, headR * 0.1, 0, 0, Math.PI * 2);
    ctx.ellipse(eyeRx + 1.5, headR * 0.22, headR * 0.16, headR * 0.1, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // Eyes (with deterministic blink)
  if (isBlinking) {
    ctx.strokeStyle = '#18181B';
    ctx.lineWidth = 1.6;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(eyeLx - 2.2, eyeY);
    ctx.lineTo(eyeLx + 2.2, eyeY);
    ctx.moveTo(eyeRx - 2.2, eyeY);
    ctx.lineTo(eyeRx + 2.2, eyeY);
    ctx.stroke();
  } else if (activeExpr === 'happy') {
    ctx.strokeStyle = '#18181B';
    ctx.lineWidth = 1.7;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(eyeLx, eyeY + 1, 2.3, Math.PI * 1.1, Math.PI * 1.9);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(eyeRx, eyeY + 1, 2.3, Math.PI * 1.1, Math.PI * 1.9);
    ctx.stroke();
  } else {
    const eyeR = activeExpr === 'surprised' ? 2.6 : 2.1;
    // White sclera for surprised
    if (activeExpr === 'surprised') {
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(eyeLx, eyeY, eyeR + 1.1, 0, Math.PI * 2);
      ctx.arc(eyeRx, eyeY, eyeR + 1.1, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = '#18181B';
    ctx.beginPath();
    ctx.arc(eyeLx + 0.4, eyeY, eyeR, 0, Math.PI * 2);
    ctx.arc(eyeRx + 0.4, eyeY, eyeR, 0, Math.PI * 2);
    ctx.fill();
    // Specular dot
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.arc(eyeLx + 1.0, eyeY - 0.7, 0.75, 0, Math.PI * 2);
    ctx.arc(eyeRx + 1.0, eyeY - 0.7, 0.75, 0, Math.PI * 2);
    ctx.fill();
  }

  // Eyebrows
  const browColor = cast.hairColor === 'white' ? '#B0B7C3' : hairShadow;
  ctx.strokeStyle = browColor;
  ctx.lineWidth = 1.5;
  ctx.lineCap = 'round';
  const browY = eyeY - 4.0 - (activeExpr === 'surprised' ? 1.8 : 0);
  const browTilt =
    activeExpr === 'angry'
      ? 1.8
      : activeExpr === 'sad' || activeExpr === 'worried'
        ? -1.6
        : 0;
  ctx.beginPath();
  ctx.moveTo(eyeLx - 2.3, browY - browTilt * 0.6);
  ctx.lineTo(eyeLx + 2.3, browY + browTilt * 0.6);
  ctx.moveTo(eyeRx - 2.3, browY + browTilt * 0.6);
  ctx.lineTo(eyeRx + 2.3, browY - browTilt * 0.6);
  ctx.stroke();

  // Small simple nose
  ctx.strokeStyle = shadeHex(skinShadow, -0.2);
  ctx.lineWidth = 1.25;
  ctx.beginPath();
  ctx.moveTo(fOffX + 1.5, eyeY + 1.8);
  ctx.lineTo(fOffX + 2.6, eyeY + 4.3);
  ctx.lineTo(fOffX + 1.3, eyeY + 4.6);
  ctx.stroke();

  // Mouth (flaps deterministically ONLY inside speak windows)
  const mouthX = fOffX + 1.1;
  const mouthY = headR * 0.44;
  if (isSpeaking) {
    const flap = Math.abs(Math.sin(localTime * 13.5 + (charSeed % 11)));
    const openH = 1.1 + flap * 2.9;
    ctx.fillStyle = '#7F1D1D';
    ctx.beginPath();
    ctx.ellipse(mouthX, mouthY, 3.3, openH, 0, 0, Math.PI * 2);
    ctx.fill();
    if (openH > 2.2) {
      ctx.fillStyle = '#F8FAFC';
      ctx.fillRect(mouthX - 1.8, mouthY - openH + 0.4, 3.6, 1.0);
    }
  } else if (activeExpr === 'happy') {
    ctx.strokeStyle = '#3F1D1D';
    ctx.lineWidth = 1.65;
    ctx.beginPath();
    ctx.arc(mouthX, mouthY - 1.2, 3.6, 0.15 * Math.PI, 0.85 * Math.PI);
    ctx.stroke();
  } else if (activeExpr === 'sad' || activeExpr === 'worried') {
    ctx.strokeStyle = '#3F1D1D';
    ctx.lineWidth = 1.55;
    ctx.beginPath();
    ctx.arc(mouthX, mouthY + 2.6, 3.2, 1.18 * Math.PI, 1.82 * Math.PI);
    ctx.stroke();
  } else if (activeExpr === 'surprised') {
    ctx.fillStyle = '#7F1D1D';
    ctx.beginPath();
    ctx.ellipse(mouthX, mouthY + 0.4, 2.3, 3.1, 0, 0, Math.PI * 2);
    ctx.fill();
  } else if (activeExpr === 'angry') {
    ctx.strokeStyle = '#3F1D1D';
    ctx.lineWidth = 1.7;
    ctx.beginPath();
    ctx.moveTo(mouthX - 3.2, mouthY + 1);
    ctx.lineTo(mouthX + 0.2, mouthY - 0.5);
    ctx.lineTo(mouthX + 3.2, mouthY + 0.8);
    ctx.stroke();
  } else {
    ctx.strokeStyle = '#3F1D1D';
    ctx.lineWidth = 1.55;
    ctx.beginPath();
    ctx.moveTo(mouthX - 2.8, mouthY);
    ctx.quadraticCurveTo(mouthX, mouthY + 1.0, mouthX + 3.0, mouthY - 0.2);
    ctx.stroke();
  }

  // 9. BEARD
  if (cast.beard === 'short') {
    ctx.fillStyle = hairBase;
    ctx.beginPath();
    ctx.arc(0.5, headR * 0.15, headR * 0.94, 0.12 * Math.PI, 0.88 * Math.PI);
    ctx.quadraticCurveTo(0.5, headR * 0.65, -headR * 0.86, headR * 0.42);
    ctx.closePath();
    ctx.fill();
  } else if (cast.beard === 'full') {
    ctx.fillStyle = hairBase;
    ctx.beginPath();
    ctx.moveTo(-headR * 0.88, headR * 0.1);
    ctx.quadraticCurveTo(-headR * 0.95, headR * 1.15, 1, headR * 1.42);
    ctx.quadraticCurveTo(headR * 0.98, headR * 1.1, headR * 0.92, headR * 0.12);
    ctx.quadraticCurveTo(mouthX, headR * 0.68, -headR * 0.88, headR * 0.1);
    ctx.closePath();
    ctx.fill();
    if (outline) {
      ctx.strokeStyle = outlineColor;
      ctx.lineWidth = outlineW * 0.75;
      ctx.stroke();
    }
    // Re-draw mouth highlight inside full beard if speaking or smiling
    if (isSpeaking) {
      ctx.fillStyle = '#F8FAFC';
      ctx.beginPath();
      ctx.ellipse(mouthX, mouthY, 2.5, 1.3, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // 10. HAIR-FRONT
  if (cast.hair !== 'bald') {
    ctx.fillStyle = hairBase;
    if (cast.hair === 'curly') {
      for (let i = -2; i <= 2; i++) {
        ctx.beginPath();
        ctx.arc(i * headR * 0.38, -headR * 0.82 + Math.abs(i) * 1.6, headR * 0.36, 0, Math.PI * 2);
        ctx.fill();
      }
    } else {
      ctx.beginPath();
      ctx.arc(0, -headR * 0.12, headR * 1.03, Math.PI * 0.98, Math.PI * 2.02);
      ctx.quadraticCurveTo(headR * 0.35, -headR * 0.42, -headR * 0.22, -headR * 0.46);
      ctx.quadraticCurveTo(-headR * 0.72, -headR * 0.42, -headR * 1.02, -headR * 0.08);
      ctx.closePath();
      ctx.fill();
    }
  } else {
    // Subtle side fringe for bald elder
    ctx.fillStyle = hairBase;
    ctx.beginPath();
    ctx.ellipse(-headR * 0.85, -headR * 0.15, 2.2, 4.5, -0.2, 0, Math.PI * 2);
    ctx.fill();
  }

  // 11. HEADWEAR
  if (cast.headwear === 'cap') {
    ctx.fillStyle = topBase;
    ctx.beginPath();
    ctx.arc(0, -headR * 0.2, headR * 1.05, Math.PI, Math.PI * 2);
    ctx.closePath();
    ctx.fill();
    // Visor pointing forward (+X)
    ctx.fillStyle = shadeHex(topBase, -0.22);
    ctx.beginPath();
    ctx.ellipse(headR * 0.65, -headR * 0.22, headR * 0.72, 2.7, 0.08, 0, Math.PI * 2);
    ctx.fill();
    if (outline) {
      ctx.strokeStyle = outlineColor;
      ctx.lineWidth = outlineW * 0.85;
      ctx.stroke();
    }
  } else if (cast.headwear === 'turban') {
    const tColor = shadeHex(topBase, 0.25);
    const tShade = topBase;
    ctx.fillStyle = tColor;
    ctx.beginPath();
    ctx.ellipse(0, -headR * 0.72, headR * 1.18, headR * 0.62, -0.06, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = tShade;
    ctx.beginPath();
    ctx.ellipse(headR * 0.15, -headR * 0.56, headR * 1.12, headR * 0.34, 0.08, 0, Math.PI * 2);
    ctx.fill();
    if (outline) {
      ctx.strokeStyle = outlineColor;
      ctx.lineWidth = outlineW * 0.85;
      ctx.stroke();
    }
  } else if (cast.headwear === 'scarf') {
    ctx.fillStyle = shadeHex(topBase, 0.16);
    ctx.beginPath();
    ctx.arc(0, -headR * 0.05, headR * 1.12, Math.PI * 0.68, Math.PI * 2.15);
    ctx.lineTo(headR * 0.85, headR * 0.2);
    ctx.quadraticCurveTo(0, -headR * 0.56, -headR * 0.88, headR * 0.45);
    ctx.closePath();
    ctx.fill();
    // Drape over shoulder
    roundedRect(ctx, -headR * 0.92, headR * 0.65, headR * 1.4, headR * 0.7, 4);
    ctx.fill();
  } else if (cast.headwear === 'hat') {
    ctx.fillStyle = bottomBase;
    roundedRect(ctx, -headR * 0.78, -headR * 1.48, headR * 1.56, headR * 0.88, 3);
    ctx.fill();
    ctx.fillStyle = topBase;
    ctx.fillRect(-headR * 0.78, -headR * 0.78, headR * 1.56, 3);
    ctx.fillStyle = bottomShadow;
    ctx.beginPath();
    ctx.ellipse(0.5, -headR * 0.58, headR * 1.45, 2.8, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore(); // End head group

  // 12. FRONT ARM
  drawLimbCapsule(
    ctx,
    shFrontX,
    shFrontY,
    elFrontX,
    elFrontY,
    hdFrontX,
    hdFrontY,
    5.6,
    skinBase,
    outline,
    outlineColor,
    outlineW
  );
  drawLimbCapsule(
    ctx,
    shFrontX,
    shFrontY,
    lerp(shFrontX, elFrontX, 0.72),
    lerp(shFrontY, elFrontY, 0.72),
    lerp(shFrontX, elFrontX, 0.72),
    lerp(shFrontY, elFrontY, 0.72),
    6.6,
    topBase,
    outline,
    outlineColor,
    outlineW * 0.85
  );
  // Hand circle
  ctx.fillStyle = skinBase;
  ctx.beginPath();
  ctx.arc(hdFrontX, hdFrontY, 3.2, 0, Math.PI * 2);
  ctx.fill();
  if (outline) {
    ctx.strokeStyle = outlineColor;
    ctx.lineWidth = 1.2;
    ctx.stroke();
  }

  ctx.restore();
}
