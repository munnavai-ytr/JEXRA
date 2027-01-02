import type { VideoPlan } from '../plan/types';
import type { ModuleRegistry } from '../registry/registry';
import {
  ENGINE_SPEC_VERSION,
  SPEC_BOUNDS,
  isValidCaptionPhraseStyleId,
  type CaptionPhraseStyleId,
  type Scene,
  type SpecNode,
  type TransitionIn,
  type VideoSpec,
} from '../spec/types';
import { clamp, isHexColor, roundNum, type Vec3 } from '../util/rng';
import { applyBehaviors } from './behaviors';
import { getPhrasesForSpec } from './captionPhrases';
import { evaluateClipView, resolveClips, type FrameView } from './clips';
import { outputToSourceTime } from './speed';
import {
  evalNumAnim,
  evalScaleAnim,
  evalVec3Anim,
  resolveColor,
  resolvePropsColors,
} from './ease';

export interface SceneLayoutResult {
  scenes: Scene[];
  totalDuration: number;
}

export function layoutScenes(scenes: readonly Scene[]): SceneLayoutResult {
  let cursor = 0;
  const laidOut: Scene[] = new Array(scenes.length);
  for (let i = 0; i < scenes.length; i += 1) {
    const sc = scenes[i];
    const start = roundNum(cursor, 4);
    laidOut[i] = { ...sc, start };
    cursor = start + sc.dur;
  }
  return {
    scenes: laidOut,
    totalDuration: roundNum(cursor, 4),
  };
}

export interface LocatedTime {
  t: number;
  sceneIndex: number;
  local: number;
  view?: FrameView;
  transition?: {
    fromIndex: number;
    fromLocal?: number;
    fromView?: FrameView;
    progress: number;
    type: TransitionIn['type'];
    dir?: TransitionIn['dir'];
  };
}

const EPSILON = 1e-6;

export function locateTime(spec: VideoSpec, rawT: number): LocatedTime {
  const clips = resolveClips(spec);
  if (clips) {
    const total = clips[clips.length - 1].end;
    const maxT = Math.max(0, total - EPSILON);
    const t = clamp(rawT, 0, maxT);

    let clipIdx = 0;
    for (let i = 0; i < clips.length; i += 1) {
      const c = clips[i];
      if (t >= c.start && (t < c.end || i === clips.length - 1)) {
        clipIdx = i;
        break;
      }
    }

    const clip = clips[clipIdx];
    const withinClip = clamp(t - clip.start, 0, clip.dur);
    const local = clamp(
      outputToSourceTime(clip.start, clip.in, clip.speed, clip.start + withinClip),
      clip.in,
      clip.out
    );
    const view = evaluateClipView(clip.keys, local);
    const tr = clip.transition;

    if (
      clipIdx > 0 &&
      tr &&
      tr.type !== 'cut' &&
      tr.dur > 0 &&
      withinClip < tr.dur
    ) {
      const prevClip = clips[clipIdx - 1];
      const fromView = evaluateClipView(prevClip.keys, prevClip.out);
      return {
        t,
        sceneIndex: clip.sceneIndex,
        local,
        ...(view ? { view } : {}),
        transition: {
          fromIndex: prevClip.sceneIndex,
          fromLocal: prevClip.out,
          ...(fromView ? { fromView } : {}),
          progress: clamp(withinClip / tr.dur, 0, 1),
          type: tr.type,
          ...(tr.dir ? { dir: tr.dir } : {}),
        },
      };
    }

    return { t, sceneIndex: clip.sceneIndex, local, ...(view ? { view } : {}) };
  }

  const scenes = spec.scenes;
  const lastScene = scenes[scenes.length - 1];
  const computedTotal = lastScene ? lastScene.start + lastScene.dur : 0;
  const total = computedTotal > 0 ? computedTotal : spec.meta.durationSec;
  const maxT = Math.max(0, total - EPSILON);
  const t = clamp(rawT, 0, maxT);

  let sceneIndex = 0;
  for (let i = 0; i < scenes.length; i += 1) {
    const sc = scenes[i];
    if (t >= sc.start && (t < sc.start + sc.dur || i === scenes.length - 1)) {
      sceneIndex = i;
      break;
    }
  }

  const scene = scenes[sceneIndex];
  const local = clamp(t - scene.start, 0, scene.dur);
  const tr = scene.transitionIn;

  if (
    sceneIndex > 0 &&
    tr &&
    tr.type !== 'cut' &&
    tr.dur > 0 &&
    local < tr.dur
  ) {
    return {
      t,
      sceneIndex,
      local,
      transition: {
        fromIndex: sceneIndex - 1,
        progress: clamp(local / tr.dur, 0, 1),
        type: tr.type,
        dir: tr.dir,
      },
    };
  }

  return { t, sceneIndex, local };
}

export interface FrameNode {
  id: string;
  parentId: string | null;
  module: string;
  props: Record<string, unknown>;
  pos: Vec3;
  rotDeg: Vec3;
  scale: Vec3;
  visible: boolean;
}

export interface FrameEffect {
  module: string;
  props: Record<string, unknown>;
}

export interface FrameCaptionWord {
  text: string;
  wordIndex: number;
  progress: number;
  active?: boolean;
  activePhraseIndex?: number;
  phraseProgress?: number;
  phraseStyle?: CaptionPhraseStyleId;
  isWordPhraseStyle?: boolean;
  phraseIndex?: number;
}

export interface FrameState {
  t: number;
  sceneIndex: number;
  localT: number;
  background: {
    kind: 'color' | 'gradient';
    a: string;
    b?: string;
    angleDeg?: number;
  };
  camera: {
    pos: Vec3;
    target: Vec3;
    fovDeg: number;
    roll: number;
  };
  view?: FrameView;
  nodes: FrameNode[];
  effects: FrameEffect[];
  transition?: {
    type: TransitionIn['type'];
    progress: number;
    dir?: TransitionIn['dir'];
    fromScene: number;
    fromLocal?: number;
    fromView?: FrameView;
  };
  caption?: FrameCaptionWord[];
  stats: {
    nodes: number;
    triangles: number;
    draws: number;
  };
}

function isNodeVisible(node: SpecNode, localT: number, parentVisible: boolean): boolean {
  if (!parentVisible) return false;
  if (node.visible) {
    if (node.visible.from !== undefined && localT < node.visible.from) return false;
    if (node.visible.to !== undefined && localT > node.visible.to) return false;
  }
  return true;
}

export function evaluateCaptionsAt(spec: VideoSpec, t: number): FrameCaptionWord[] | undefined {
  const words = spec.captions.words;
  if (spec.captions.mode !== 'words' || !words || words.length === 0) {
    return undefined;
  }

  const globalStyle = isValidCaptionPhraseStyleId(spec.captions.phraseStyle)
    ? spec.captions.phraseStyle
    : undefined;
  const hasWordStyle = !globalStyle && words.some((w) => isValidCaptionPhraseStyleId(w.phraseStyle));

  // Preserve exact legacy 1-word behavior when no phrase style is set anywhere
  if (!globalStyle && !hasWordStyle) {
    const active: FrameCaptionWord[] = [];
    for (let i = 0; i < words.length; i += 1) {
      const w = words[i];
      if (t >= w.t0 && t <= w.t1) {
        const span = Math.max(0.001, w.t1 - w.t0);
        active.push({
          text: w.text,
          wordIndex: i,
          progress: clamp((t - w.t0) / span, 0, 1),
        });
      }
    }
    return active.length > 0 ? active : undefined;
  }

  const phrases = getPhrasesForSpec(spec);
  if (phrases.length === 0) return undefined;

  let activePhrase = undefined as (typeof phrases)[number] | undefined;
  for (let p = 0; p < phrases.length; p += 1) {
    const cur = phrases[p];
    const next = phrases[p + 1];
    const bridgesRight = next !== undefined && Math.abs(cur.visibleEnd - next.start) < 1e-6;
    if (t >= cur.start && (bridgesRight ? t < cur.visibleEnd : t <= cur.visibleEnd)) {
      activePhrase = cur;
      break;
    }
  }
  if (!activePhrase) return undefined;

  const phraseStyle = activePhrase.phraseStyle;
  if (!phraseStyle) {
    // Fallback to exact legacy 1-word rendering for unstyled spans when global phraseStyle is absent
    const active: FrameCaptionWord[] = [];
    for (const w of activePhrase.words) {
      if (t >= w.t0 && t <= w.t1) {
        const span = Math.max(0.001, w.t1 - w.t0);
        active.push({
          text: w.text,
          wordIndex: w.wordIndex,
          progress: clamp((t - w.t0) / span, 0, 1),
        });
      }
    }
    return active.length > 0 ? active : undefined;
  }

  const pw = activePhrase.words;
  let activeIdx = 0;
  for (let k = 0; k < pw.length; k += 1) {
    if (pw[k].t0 <= t) {
      activeIdx = k;
    } else {
      break;
    }
  }

  const phraseSpan = Math.max(0.001, activePhrase.visibleEnd - activePhrase.start);
  const phraseProgress = clamp((t - activePhrase.start) / phraseSpan, 0, 1);

  return pw.map((w, k) => {
    const wSpan = Math.max(0.001, w.t1 - w.t0);
    const wordProgress = t < w.t0 ? 0 : t >= w.t1 ? 1 : clamp((t - w.t0) / wSpan, 0, 1);
    return {
      text: w.text,
      wordIndex: w.wordIndex,
      progress: wordProgress,
      active: k === activeIdx,
      activePhraseIndex: activeIdx,
      phraseProgress,
      phraseStyle,
      ...(activePhrase.hasWordStyleOverride ? { isWordPhraseStyle: true } : {}),
      phraseIndex: activePhrase.index,
    };
  });
}

/**
 * Evaluates a single scene at scene-local time `localT` with no transition info.
 * Used directly by the renderer to freeze outgoing scenes at `localT = scene.dur`.
 */
export function evaluateSceneAt(
  spec: VideoSpec,
  registry: ModuleRegistry,
  sceneIndex: number,
  rawLocalT: number
): FrameState {
  const safeIndex = clamp(Math.trunc(sceneIndex), 0, Math.max(0, spec.scenes.length - 1));
  const scene = spec.scenes[safeIndex];
  const localT = clamp(rawLocalT, 0, scene.dur);
  const t = scene.start + localT;
  const seed = spec.meta.seed;
  const palette = spec.palette;

  const bgRaw = scene.background;
  const background: FrameState['background'] = bgRaw
    ? {
        kind: bgRaw.kind,
        a: resolveColor(bgRaw.a, palette),
        ...(bgRaw.b ? { b: resolveColor(bgRaw.b, palette) } : {}),
        ...(bgRaw.angleDeg !== undefined ? { angleDeg: bgRaw.angleDeg } : {}),
      }
    : {
        kind: 'color',
        a: palette.bg.toLowerCase(),
      };

  const nodes: FrameNode[] = [];
  const nodePosById = new Map<string, Vec3>();
  let totalTriangles = 0;
  let totalDraws = 0;

  const walk = (list: readonly SpecNode[], parentId: string | null, parentVisible: boolean) => {
    for (let i = 0; i < list.length; i += 1) {
      const node = list[i];
      const visible = isNodeVisible(node, localT, parentVisible);
      const tf = node.transform;

      const basePos = evalVec3Anim(tf?.pos, localT, [0, 0, 0]);
      const baseRot = evalVec3Anim(tf?.rot, localT, [0, 0, 0]);
      const baseScale = evalScaleAnim(tf?.scale, localT);

      const transformed = node.behaviors?.length
        ? applyBehaviors(
            node.behaviors,
            { pos: basePos, rotDeg: baseRot, scale: baseScale },
            {
              localT,
              seed,
              nodeId: node.id,
              lookupNodePos: (id) => nodePosById.get(id),
            }
          )
        : { pos: basePos, rotDeg: baseRot, scale: baseScale };

      nodePosById.set(node.id, transformed.pos);

      const resolvedProps = resolvePropsColors(node.props, palette);
      nodes.push({
        id: node.id,
        parentId,
        module: node.module,
        props: resolvedProps,
        pos: transformed.pos,
        rotDeg: transformed.rotDeg,
        scale: transformed.scale,
        visible,
      });

      if (visible) {
        const def = registry.get(node.module);
        if (def) {
          const cost = def.cost(node.props);
          totalTriangles += cost.triangles ?? 0;
          totalDraws += cost.draws ?? 0;
        }
      }

      if (node.children && node.children.length > 0) {
        walk(node.children, node.id, visible);
      }
    }
  };

  walk(scene.nodes, null, true);

  // Evaluate camera on top of node positions so `follow` can track any node in the scene.
  const camBasePos = evalVec3Anim(scene.camera.pos, localT, [0, 1.2, 3]);
  let camTarget = evalVec3Anim(scene.camera.target, localT, [0, 0, 0]);
  const camRoll = evalNumAnim(scene.camera.roll, localT, 0);

  let camPos = camBasePos;
  if (scene.camera.behaviors && scene.camera.behaviors.length > 0) {
    const camTransformed = applyBehaviors(
      scene.camera.behaviors,
      { pos: camBasePos, rotDeg: [0, 0, 0], scale: [1, 1, 1] },
      {
        localT,
        seed,
        nodeId: `__cam_${scene.id}`,
        lookupNodePos: (id) => nodePosById.get(id),
      }
    );
    camPos = camTransformed.pos;

    for (let i = 0; i < scene.camera.behaviors.length; i += 1) {
      const b = scene.camera.behaviors[i];
      if (b.type === 'follow') {
        const targetNodePos = nodePosById.get(b.nodeId);
        if (targetNodePos) {
          camTarget = [targetNodePos[0], targetNodePos[1], targetNodePos[2]];
        }
      }
    }
  }

  // Evaluate active effects
  const effects: FrameEffect[] = [];
  if (scene.effects && scene.effects.length > 0) {
    for (let i = 0; i < scene.effects.length; i += 1) {
      const fx = scene.effects[i];
      if (fx.from !== undefined && localT < fx.from) continue;
      if (fx.to !== undefined && localT > fx.to) continue;
      effects.push({
        module: fx.module,
        props: resolvePropsColors(fx.props, palette),
      });
      const def = registry.get(fx.module);
      if (def) {
        const cost = def.cost(fx.props);
        totalDraws += cost.draws ?? 0;
      }
    }
  }

  const caption = evaluateCaptionsAt(spec, t);

  const frame: FrameState = {
    t,
    sceneIndex: safeIndex,
    localT,
    background,
    camera: {
      pos: camPos,
      target: camTarget,
      fovDeg: scene.camera.fovDeg,
      roll: camRoll,
    },
    nodes,
    effects,
    stats: {
      nodes: nodes.length,
      triangles: totalTriangles,
      draws: totalDraws,
    },
  };

  if (caption) {
    frame.caption = caption;
  }

  return frame;
}

export function evaluateFrame(
  spec: VideoSpec,
  registry: ModuleRegistry,
  rawT: number
): FrameState {
  const located = locateTime(spec, rawT);
  const frame = evaluateSceneAt(spec, registry, located.sceneIndex, located.local);
  if (frame.t !== located.t) {
    frame.t = located.t;
    const caption = evaluateCaptionsAt(spec, located.t);
    if (caption) {
      frame.caption = caption;
    } else {
      delete frame.caption;
    }
  }

  if (located.view) {
    frame.view = located.view;
  }

  if (located.transition) {
    frame.transition = {
      type: located.transition.type,
      progress: located.transition.progress,
      ...(located.transition.dir ? { dir: located.transition.dir } : {}),
      fromScene: located.transition.fromIndex,
      ...(located.transition.fromLocal !== undefined
        ? { fromLocal: located.transition.fromLocal }
        : {}),
      ...(located.transition.fromView ? { fromView: located.transition.fromView } : {}),
    };
  }

  return frame;
}

/**
 * Pure bridge from F2's VideoPlan to an empty validated VideoSpec skeleton for F5 Director.
 */
export function skeletonFromPlan(
  plan: VideoPlan,
  opts: { seed: number; fps?: 24 | 30 }
): VideoSpec {
  const validHexes = plan.style.palette
    .map((c) => c.trim().toLowerCase())
    .filter((c) => isHexColor(c));

  const bg = validHexes[0] ?? '#0f172a';
  const colors = validHexes.slice(1, 9);

  const rawScenes: Scene[] = plan.beats.slice(0, 24).map((beat, idx) => ({
    id: `s${idx + 1}`,
    beatId: beat.id,
    start: 0,
    dur: clamp(roundNum(beat.seconds, 2), SPEC_BOUNDS.sceneDurMin, SPEC_BOUNDS.sceneDurMax),
    background: {
      kind: 'color',
      a: '$bg',
    },
    camera: {
      fovDeg: 40,
      pos: [0, 1.2, 3],
      target: [0, 0.8, 0],
    },
    nodes: [],
  }));

  const { scenes, totalDuration } = layoutScenes(rawScenes);
  const safeDuration = clamp(totalDuration, SPEC_BOUNDS.totalDurMin, SPEC_BOUNDS.totalDurMax);
  const safeTitle = plan.title.trim().slice(0, 60) || 'Untitled Video';
  const safeSeed = Math.trunc(opts.seed) || 1;

  return {
    v: ENGINE_SPEC_VERSION,
    meta: {
      id: `spec_${Math.abs(safeSeed)}`,
      title: safeTitle,
      aspect: '9:16',
      width: 1080,
      height: 1920,
      fps: opts.fps === 24 ? 24 : 30,
      durationSec: safeDuration,
      seed: safeSeed,
    },
    palette: {
      bg,
      colors: colors.length > 0 ? colors : ['#f59e0b', '#f8fafc'],
    },
    scenes,
    captions: {
      mode: 'words',
      words: [],
    },
    audio: {},
  };
}
