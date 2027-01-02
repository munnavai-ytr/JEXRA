import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {
  BASIC_TRANSITION_TYPES,
  JEXRA_TRANSITION_TYPES,
  SPEC_BOUNDS,
  TRENDING_TRANSITION_TYPES,
  TRANSITION_TYPE_IDS,
  TransitionInSchema,
  createRegistry,
  isValidTransitionType,
  registerCoreModules,
  validateSpec,
} from '@/lib/engine';
import {
  DEFAULT_CLIP_TRANSITION_DUR_SEC,
  MAX_TRANSITION_RATIO,
  applyClipOp,
  applyTransitionToAllClips,
  computeMaxTransitionDurSec,
  getMaxTransitionDurSec,
  setClipTransition,
} from '@/lib/editor/clipOps';
import { PatchOpSchema } from '@/lib/edit/patchOps';
import {
  createEditHistoryBuffer,
  pushEditSnapshot,
} from '@/lib/edit/history';
import {
  COMPOSITE_FRAG,
  TRANSITION_GROUPS,
  TRANSITION_LABELS,
  TRANSITION_MODE_BY_TYPE,
  transitionParams,
} from '@/lib/render3d';

const EXPECTED_TRENDING = [
  ['dip_black', 'Black Fade'],
  ['white_flash', 'White Flash'],
  ['blur', 'Blur'],
  ['zoom_swipe', 'Zoom Swipe'],
  ['pull_out', 'Pull Out'],
  ['flash_zoom', 'Flash Zoom'],
  ['bounce_drop', 'Bounce Drop'],
  ['shake', 'Quake'],
  ['glitch', 'Glitch'],
  ['liquid', 'Liquid Warp'],
  ['light_sweep', 'Light Sweep'],
  ['spin', 'Spin'],
  ['heat_flash', 'Heat Flash'],
  ['flip', 'Swipe Flip'],
  ['echo', 'Echo Shift'],
  ['stretch', 'Velocity Stretch'],
];

const EXPECTED_JEXRA = [
  ['voxel_build', 'Voxel Build'],
  ['portal_ring', 'Portal Ring'],
  ['ink_spread', 'Ink Spread'],
  ['paper_tear', 'Paper Tear'],
  ['shutter', 'Shutter'],
  ['amber_sweep', 'Amber Sweep'],
];

function makeSpec(durs = [5, 5, 2]) {
  let start = 0;
  const scenes = durs.map((dur, idx) => {
    const sc = {
      id: `s${idx + 1}`,
      start,
      dur,
      ...(idx > 0 ? { transitionIn: { type: 'fade', dur: 0.4 } } : {}),
      camera: {
        fovDeg: 45,
        pos: [0, 1.5, 5],
        target: [0, 0.5, 0],
      },
      nodes: [
        {
          id: `n${idx + 1}`,
          type: 'prim',
          props: { shape: 'box', color: '#4488cc' },
        },
      ],
    };
    start += dur;
    return sc;
  });

  return {
    v: 1,
    meta: {
      title: 'Transition Test',
      fps: 30,
      durationSec: start,
      style: 'minimal',
      language: 'en',
    },
    palette: {
      bg: '#101418',
      colors: ['#ffffff', '#e3a63f', '#226688', '#aa3344'],
    },
    scenes,
    captions: {
      style: 'clean',
      words: [],
    },
    audio: {},
  };
}

function makePlan() {
  return {
    title: 'Transition Test',
    beats: [],
  };
}

test('all 27 transition IDs, groups, labels, and unique modes match spec', () => {
  assert.deepEqual([...BASIC_TRANSITION_TYPES], ['cut', 'fade', 'slide', 'zoom', 'wipe']);
  assert.deepEqual(
    [...TRENDING_TRANSITION_TYPES],
    EXPECTED_TRENDING.map(([id]) => id)
  );
  assert.deepEqual(
    [...JEXRA_TRANSITION_TYPES],
    EXPECTED_JEXRA.map(([id]) => id)
  );
  assert.equal(TRANSITION_TYPE_IDS.length, 27);

  for (const [id, label] of [...EXPECTED_TRENDING, ...EXPECTED_JEXRA]) {
    assert.equal(TRANSITION_LABELS[id], label);
    assert.equal(isValidTransitionType(id), true);
  }
  assert.equal(isValidTransitionType('unknown_fx'), false);

  const modes = new Set(TRANSITION_TYPE_IDS.map((id) => TRANSITION_MODE_BY_TYPE[id]));
  assert.equal(modes.size, 27);
  for (let m = 0; m < 27; m += 1) {
    assert.equal(modes.has(m), true, `missing shader mode ${m}`);
  }

  assert.deepEqual(
    TRANSITION_GROUPS.map((g) => g.label),
    ['Trending', 'JEXRA', 'Basic']
  );
});

test('transitionParams handles all 27 IDs deterministically at 0, 0.5, and 1', () => {
  for (const id of TRANSITION_TYPE_IDS) {
    const p0 = transitionParams(id, 0);
    const pMidA = transitionParams(id, 0.5);
    const pMidB = transitionParams(id, 0.5);
    const p1 = transitionParams(id, 1);

    assert.equal(p0.rawProgress, 0);
    assert.equal(p1.rawProgress, 1);
    assert.equal(p0.mode, TRANSITION_MODE_BY_TYPE[id]);
    assert.equal(pMidA.mode, TRANSITION_MODE_BY_TYPE[id]);
    assert.deepEqual(pMidA, pMidB, `${id} must be deterministic`);

    assert.equal(transitionParams(id, -1).rawProgress, 0);
    assert.equal(transitionParams(id, 2).rawProgress, 1);

    if (id !== 'cut') {
      assert.equal(p0.eased, 0);
      assert.equal(p1.eased, 1);
    }

    assert.ok(Number.isFinite(pMidA.outScale) && Number.isFinite(pMidA.inScale));
    assert.ok(Number.isFinite(pMidA.outAlpha) && Number.isFinite(pMidA.inAlpha));
  }

  // Existing 5 basic modes stay identical
  assert.equal(transitionParams('cut', 0.5).mode, 0);
  assert.equal(transitionParams('fade', 0).outAlpha, 1);
  assert.equal(transitionParams('fade', 1).inAlpha, 1);
  assert.equal(transitionParams('zoom', 1).outScale, 1.6);
  assert.equal(transitionParams('wipe', 0.5).mode, 4);
});

test('TransitionInSchema, validateSpec, PatchOpSchema, and prompts allow all 27 IDs', () => {
  const registry = createRegistry();
  registerCoreModules(registry);
  const promptSrc = fs.readFileSync('lib/edit/prompts.ts', 'utf8');

  for (const id of TRANSITION_TYPE_IDS) {
    const dur = id === 'cut' ? 0 : 0.5;
    assert.equal(TransitionInSchema.safeParse({ type: id, dur }).success, true, `schema ${id}`);
    assert.equal(
      PatchOpSchema.safeParse({ op: 'set_transition', sceneId: 's2', type: id }).success,
      true,
      `patchOp ${id}`
    );
    assert.equal(promptSrc.includes(id), true, `prompts.ts must list ${id}`);

    const spec = makeSpec([4, 4]);
    spec.scenes[1].transitionIn = { type: id, dur };
    const validated = validateSpec(spec, registry);
    assert.equal(validated.ok, true, `validateSpec failed for ${id}`);
    assert.equal(validated.spec.scenes[1].transitionIn?.type, id);
  }

  assert.equal(TransitionInSchema.safeParse({ type: 'bogus_tr', dur: 0.5 }).success, false);
  assert.equal(
    PatchOpSchema.safeParse({ op: 'set_transition', sceneId: 's2', type: 'bogus_tr' }).success,
    false
  );

  // Old project with only basic transitions and no spec.edit loads unchanged
  const oldSpec = makeSpec([4, 4, 4]);
  oldSpec.scenes[1].transitionIn = { type: 'slide', dur: 0.4, dir: 'l' };
  oldSpec.scenes[2].transitionIn = { type: 'wipe', dur: 0.4, dir: 'r' };
  const oldValidated = validateSpec(oldSpec, registry);
  assert.equal(oldValidated.ok, true);
  assert.equal(oldValidated.spec.edit, undefined);
  assert.equal(oldValidated.spec.scenes[1].transitionIn?.type, 'slide');
  assert.equal(oldValidated.spec.scenes[2].transitionIn?.type, 'wipe');
});

test('clip transition ops honor all 27 types, duration limits, apply-to-all (type + dur), and undo/redo', () => {
  const base = makeSpec([5, 5, 2]);
  // Pair 1 (5s, 5s): max = min(1.5, 5 * 0.4) = 1.5s
  // Pair 2 (5s, 2s): max = min(1.5, 2 * 0.4) = 0.8s
  assert.equal(computeMaxTransitionDurSec(5, 5), SPEC_BOUNDS.transitionDurMax);
  assert.equal(computeMaxTransitionDurSec(5, 2), 2 * MAX_TRANSITION_RATIO);
  assert.equal(getMaxTransitionDurSec(base, 'clip_2'), 1.5);
  assert.equal(getMaxTransitionDurSec(base, 'clip_3'), 0.8);
  assert.equal(getMaxTransitionDurSec(base, 'clip_1'), 0);

  // Set a JEXRA transition with custom duration on clip_2
  const res1 = setClipTransition(base, 'clip_2', 'portal_ring', 1.1);
  assert.ok(res1);
  assert.equal(res1.spec.edit.clips[1].transition?.type, 'portal_ring');
  assert.equal(res1.spec.edit.clips[1].transition?.dur, 1.1);
  assert.ok(res1.playFromSec !== undefined && res1.playFromSec >= 0);

  // Clamping above max and below min (0.1s)
  const overMax = setClipTransition(base, 'clip_3', 'amber_sweep', 2.5);
  assert.ok(overMax);
  assert.equal(overMax.spec.edit.clips[2].transition?.dur, 0.8);

  const underMin = setClipTransition(base, 'clip_2', 'voxel_build', 0.01);
  assert.ok(underMin);
  assert.equal(underMin.spec.edit.clips[1].transition?.dur, 0.1);

  // cut always forces dur = 0
  const cutRes = applyClipOp(base, {
    kind: 'set_transition',
    clipId: 'clip_2',
    type: 'cut',
    dur: 0.9,
  });
  assert.ok(cutRes);
  assert.deepEqual(cutRes.spec.edit.clips[1].transition, { type: 'cut', dur: 0 });

  // Apply to all copies both type and duration, capped per pair
  const allRes = applyTransitionToAllClips(base, 'ink_spread', 1.0);
  assert.ok(allRes);
  assert.equal(allRes.spec.edit.clips[0].transition, undefined);
  assert.equal(allRes.spec.edit.clips[1].transition?.type, 'ink_spread');
  assert.equal(allRes.spec.edit.clips[1].transition?.dur, 1.0);
  assert.equal(allRes.spec.edit.clips[2].transition?.type, 'ink_spread');
  assert.equal(allRes.spec.edit.clips[2].transition?.dur, 0.8);

  // Default duration is 0.5s
  const defRes = setClipTransition(base, 'clip_2', 'shutter');
  assert.ok(defRes);
  assert.equal(defRes.spec.edit.clips[1].transition?.dur, DEFAULT_CLIP_TRANSITION_DUR_SEC);

  // Single undo/redo step restores previous transition type and duration
  const buf0 = createEditHistoryBuffer();
  const pushed = pushEditSnapshot(buf0, {
    label: 'Change transition',
    plan: makePlan(),
    spec: res1.spec,
  });
  assert.equal(pushed.pushed, true);

  const nextRes = applyClipOp(res1.spec, {
    kind: 'set_transition',
    clipId: 'clip_2',
    type: 'paper_tear',
    dur: 0.75,
  });
  assert.ok(nextRes);
  assert.equal(nextRes.spec.edit.clips[1].transition?.type, 'paper_tear');
  assert.equal(nextRes.spec.edit.clips[1].transition?.dur, 0.75);

  const undone = pushed.buffer.entries[0].spec;
  assert.equal(undone.edit.clips[1].transition?.type, 'portal_ring');
  assert.equal(undone.edit.clips[1].transition?.dur, 1.1);
});

test('COMPOSITE_FRAG has valid GLSL structure, endpoint guards, aspect/safe uniforms, and max 8/4 samples', () => {
  // Balanced braces and parens
  let braces = 0;
  let parens = 0;
  for (const ch of COMPOSITE_FRAG) {
    if (ch === '{') braces += 1;
    if (ch === '}') braces -= 1;
    if (ch === '(') parens += 1;
    if (ch === ')') parens -= 1;
    assert.ok(braces >= 0, 'unmatched closing brace in COMPOSITE_FRAG');
    assert.ok(parens >= 0, 'unmatched closing paren in COMPOSITE_FRAG');
  }
  assert.equal(braces, 0, 'unbalanced braces in COMPOSITE_FRAG');
  assert.equal(parens, 0, 'unbalanced parens in COMPOSITE_FRAG');

  // Every mode 5..26 explicitly implemented
  for (let m = 5; m <= 26; m += 1) {
    assert.equal(
      COMPOSITE_FRAG.includes(`uTrMode == ${m}`),
      true,
      `COMPOSITE_FRAG missing mode ${m}`
    );
  }

  // Exact endpoints guard for new modes
  assert.equal(COMPOSITE_FRAG.includes('uProgress <= 0.0001'), true);
  assert.equal(COMPOSITE_FRAG.includes('uProgress >= 0.9999'), true);

  // Required uniforms & constraints
  assert.equal(COMPOSITE_FRAG.includes('uniform float uAspect;'), true);
  assert.equal(COMPOSITE_FRAG.includes('uniform float uSafeMode;'), true);
  assert.equal(COMPOSITE_FRAG.includes('uniform vec3 uAccentColor;'), true);
  assert.equal(/Math\.random|Date\.now|performance\.now/.test(COMPOSITE_FRAG), false);
  assert.equal(/pow\([^)]*,\s*2\.0\)/.test(COMPOSITE_FRAG), false);

  // Sample loop bounds capped at 8 normal / 4 safe
  assert.equal(COMPOSITE_FRAG.includes('int count = safe ? 4 : 8;'), true);
  assert.equal(COMPOSITE_FRAG.includes('int halfCount = safe ? 2 : 4;'), true);
});

test('TransitionSheet uses tabbed 4-col grid, ONE shared WebGL context, exact shader, ~15fps observer, and release duration commit', () => {
  const src = fs.readFileSync('components/new/editor/TransitionSheet.tsx', 'utf8');
  assert.equal(/<svg/i.test(src), false);
  assert.equal(src.includes('grid-cols-4'), true);
  assert.equal(src.includes('COMPOSITE_FRAG'), true);
  assert.equal(src.includes('FULLSCREEN_VERT'), true);
  assert.equal(src.includes('transitionParams'), true);
  assert.equal(src.includes('IntersectionObserver'), true);
  assert.equal(src.includes('forceContextLoss'), true);
  assert.equal(src.includes('onPointerUp'), true);
  assert.equal(src.includes('onApplyToAll'), true);
  assert.equal(src.includes('Apply to all'), true);

  // Exactly one `new THREE.WebGLRenderer` in TransitionSheet.tsx
  const matches = src.match(/new THREE\.WebGLRenderer/g) ?? [];
  assert.equal(matches.length, 1);

  // Director untouched check (only imports/references existing 5 or generic transitionIn)
  const directorPrompt = fs.readFileSync('lib/engine/director/prompts.ts', 'utf8');
  assert.equal(directorPrompt.includes('portal_ring'), false);
  assert.equal(directorPrompt.includes('amber_sweep'), false);
});
