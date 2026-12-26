import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createRegistry,
  ENGINE_LIMITS,
  registerCoreModules,
  SAMPLE_BUDGET_STRESS,
  SAMPLE_ORBIT_CUBE,
  SAMPLE_THREE_SCENE,
  summarizeIssues,
  validateSpec,
} from '../lib/engine/index.ts';

function makeRegistry() {
  const r = createRegistry();
  registerCoreModules(regOrEmpty(r));
  return r;
}

function regOrEmpty(r) {
  return r;
}

test('samples 1 and 2 validate with zero fixes', () => {
  const reg = makeRegistry();
  const r1 = validateSpec(SAMPLE_ORBIT_CUBE, reg);
  const r2 = validateSpec(SAMPLE_THREE_SCENE, reg);
  assert.equal(r1.ok, true);
  assert.deepEqual(r1.fixed, []);
  assert.equal(r2.ok, true);
  assert.deepEqual(r2.fixed, []);
});

test('budget stress sample repairs cleanly, keeps lights, and is idempotent & deterministic', () => {
  const reg = makeRegistry();
  const first = validateSpec(SAMPLE_BUDGET_STRESS, reg);
  const second = validateSpec(SAMPLE_BUDGET_STRESS, reg);

  assert.equal(first.ok, true);
  assert.deepEqual(first.spec, second.spec);
  assert.ok(first.fixed.length > 0);
  assert.ok(first.spec.scenes[0].nodes.length <= ENGINE_LIMITS.nodesPerScene);
  assert.ok(first.spec.scenes[0].nodes.some((n) => n.module === 'light'));
  assert.equal(first.spec.meta.aspect, '9:16');
  assert.equal('music' in first.spec.audio, false);

  const revalidated = validateSpec(first.spec, reg);
  assert.equal(revalidated.ok, true);
  assert.deepEqual(revalidated.fixed, []);

  const summary = summarizeIssues(first.issues);
  assert.ok(summary.length > 0 && summary.length <= 6);
});

test('validator repairs bad props, bad color ref, missing follow target, missing asset, and duplicate ids', () => {
  const reg = makeRegistry();
  const broken = structuredClone(SAMPLE_ORBIT_CUBE);
  broken.scenes[0].nodes = [
    { id: 'dup', module: 'prim', props: { shape: 'invalid_shape', size: [1, 1, 1], color: '$7' } },
    { id: 'dup', module: 'unknown.mod', props: {} },
    { id: 'img', module: 'image', props: { assetId: 'nope', size: [1, 1] } },
    { id: 'l1', module: 'light', props: { kind: 'dir', color: '#ffffff', intensity: 2 } },
  ];
  broken.scenes[0].camera.behaviors = [{ type: 'follow', nodeId: 'ghost', offset: [0, 1, 3] }];

  const res = validateSpec(broken, reg);
  assert.equal(res.ok, true);
  assert.ok(res.fixed.some((f) => f.includes('unknown module')));
  assert.ok(res.fixed.some((f) => f.includes('missing asset')));
  assert.ok(res.fixed.some((f) => f.includes('follow')));
  assert.ok(res.fixed.some((f) => f.includes('palette range')));
  assert.ok(res.fixed.some((f) => f.includes('Replaced invalid prop shape')));
  const repairedPrim = res.spec.scenes[0].nodes.find((n) => n.id === 'dup' && n.module === 'prim');
  assert.ok(repairedPrim);
  assert.equal(repairedPrim.props.shape, 'box');
  assert.deepEqual(repairedPrim.props.size, [1, 1, 1]);
  assert.equal(repairedPrim.props.color, '$0');
});

test('validator returns hard error for unsupported version, non-object, zero scenes, and > 200 KB JSON', () => {
  const reg = makeRegistry();
  assert.equal(validateSpec('not-an-object', reg).ok, false);
  assert.equal(validateSpec({ ...SAMPLE_ORBIT_CUBE, v: 2 }, reg).ok, false);
  assert.equal(validateSpec({ ...SAMPLE_ORBIT_CUBE, scenes: [] }, reg).ok, false);

  const huge = structuredClone(SAMPLE_ORBIT_CUBE);
  huge.meta.title = 'x'.repeat(210_000);
  const resHuge = validateSpec(huge, reg);
  assert.equal(resHuge.ok, false);
  assert.ok(resHuge.issues.some((i) => i.code === 'json_too_large'));
});

test('F3.1 Defect 1: per-field props salvage preserves valid fields and expands #rgb hex', async () => {
  const reg = makeRegistry();

  // Helper to validate a single prim/light node inside SAMPLE_ORBIT_CUBE
  const runNode = (module, props) => {
    const spec = structuredClone(SAMPLE_ORBIT_CUBE);
    spec.scenes[0].nodes = [
      { id: 'l1', module: 'light', props: { kind: 'dir', color: '#ffffff', intensity: 2 } },
      { id: 'target', module, props },
    ];
    const res = validateSpec(spec, reg);
    assert.equal(res.ok, true);
    assert.ok(res.fixed.length > 0, `expected fixed notes for ${JSON.stringify(props)}`);
    const reval = validateSpec(res.spec, reg);
    assert.equal(reval.ok, true);
    assert.deepEqual(reval.fixed, [], 'repaired spec must be idempotent');
    return { res, props: res.spec.scenes[0].nodes[1].props };
  };

  // 1. Unknown key removed, everything else kept
  const c1 = runNode('prim', { shape: 'sphere', size: [1, 2, 3], color: '#123456', wobble: 3 });
  assert.equal(c1.props.shape, 'sphere');
  assert.deepEqual(c1.props.size, [1, 2, 3]);
  assert.equal(c1.props.color, '#123456');
  assert.equal('wobble' in c1.props, false);

  // 2. Scalar size expanded to vector
  const c2 = runNode('prim', { shape: 'box', size: 2, color: '#123456' });
  assert.deepEqual(c2.props.size, [2, 2, 2]);
  assert.equal(c2.props.color, '#123456');

  // 3. Out-of-range scalar size expanded then clamped element-wise
  const c3 = runNode('prim', { shape: 'box', size: 500, color: '#123456' });
  assert.deepEqual(c3.props.size, [200, 200, 200]);

  // 4. Invalid enum replaced + numeric clamped, valid fields preserved
  const c4 = runNode('prim', { shape: 'banana', size: [2, 2, 2], color: '#123456', rough: 1.8 });
  assert.equal(c4.props.shape, 'box');
  assert.deepEqual(c4.props.size, [2, 2, 2]);
  assert.equal(c4.props.color, '#123456');
  assert.equal(c4.props.rough, 1);

  // 5. Wrong tuple length replaced with default, valid fields preserved
  const c5 = runNode('prim', { shape: 'cone', size: [1, 1], color: '#123456' });
  assert.equal(c5.props.shape, 'cone');
  assert.deepEqual(c5.props.size, [1, 1, 1]);
  assert.equal(c5.props.color, '#123456');

  // 6. Shorthand #fff expanded + intensity clamped on light
  const c6 = runNode('light', { kind: 'point', color: '#fff', intensity: 99 });
  assert.equal(c6.props.kind, 'point');
  assert.equal(c6.props.color, '#ffffff');
  assert.equal(c6.props.intensity, 8);
  assert.ok(c6.res.fixed.some((f) => f.includes('Expanded shorthand hex')));

  // Nested emissive salvage (unknown key + clamp + shorthand hex)
  const cNested = runNode('prim', {
    shape: 'torus',
    size: [1, 1, 1],
    color: '#abc',
    emissive: { color: '#f00', intensity: 99, extra: true },
  });
  assert.equal(cNested.props.shape, 'torus');
  assert.equal(cNested.props.color, '#aabbcc');
  assert.deepEqual(cNested.props.emissive, { color: '#ff0000', intensity: 5 });

  // Effect props salvage (fx.vignette and fx.bloom)
  const fxSpec = structuredClone(SAMPLE_ORBIT_CUBE);
  fxSpec.scenes[0].effects = [
    { module: 'fx.vignette', props: { amount: 2.5, stray: 'x' } },
    { module: 'fx.bloom', props: { amount: 1.5, threshold: 0.6, extra: 1 } },
  ];
  const fxRes = validateSpec(fxSpec, reg);
  assert.equal(fxRes.ok, true);
  assert.deepEqual(fxRes.spec.scenes[0].effects[0].props, { amount: 1 });
  assert.deepEqual(fxRes.spec.scenes[0].effects[1].props, { amount: 1, threshold: 0.6 });
  assert.deepEqual(validateSpec(fxRes.spec, reg).fixed, []);

  // Hopeless non-object props fall back to defaults without throwing
  const badProps = runNode('prim', 'hello');
  assert.equal(badProps.props.shape, 'box');
  assert.deepEqual(badProps.props.size, [1, 1, 1]);
  assert.equal(badProps.props.color, '$0');
});

test('F3.1 Defect 2: caption normalisation sorts, trims overlaps, drops invalid, preserves Bangla, stays idempotent', async () => {
  const { CAPTION_MIN_WORD_SEC, evaluateFrame } = await import('../lib/engine/index.ts');
  assert.equal(CAPTION_MIN_WORD_SEC, 0.08);

  const spec = structuredClone(SAMPLE_ORBIT_CUBE);
  spec.meta.durationSec = 6;
  spec.scenes[0].dur = 6;
  spec.captions = {
    mode: 'words',
    words: [
      { t0: 2.0, t1: 2.6, text: 'বিশ্ব' },
      { t0: 0.5, t1: 1.2, text: 'first' },
      { t0: 1.0, t1: 1.6, text: 'second' },
      { t0: 3.0, t1: 3.01, text: 'tiny' },
      { t0: 3.5, t1: 4.0, text: '   ' },
      { t0: -1.0, t1: 0.2, text: 'neg' },
      { t0: 6.2, t1: 6.8, text: 'late' },
      { t0: 5.98, t1: 6.5, text: 'endclip' },
      { t0: 4.2, t1: 4.5, text: 'x'.repeat(80) },
    ],
  };

  const res = validateSpec(spec, makeRegistry());
  assert.equal(res.ok, true);
  const words = res.spec.captions.words;
  assert.ok(words);

  // Sorted by t0 and non-overlapping
  for (let i = 1; i < words.length; i += 1) {
    assert.ok(words[i - 1].t0 <= words[i].t0, 'captions must be sorted');
    assert.ok(words[i - 1].t1 <= words[i].t0, 'captions must not overlap');
  }

  // Exact expectations
  assert.equal(words[0].text, 'first');
  assert.equal(words[0].t1, 1.0); // trimmed to next word start
  assert.equal(words[1].text, 'second');
  assert.equal(words[2].text, 'বিশ্ব'); // Bangla preserved byte-for-byte
  assert.equal(words[3].text, 'tiny');
  assert.ok(words[3].t1 - words[3].t0 >= CAPTION_MIN_WORD_SEC - 1e-9);
  assert.equal(words[4].text.length, 40); // 80-char trimmed to 40
  assert.equal(words.some((w) => w.text === 'neg' || w.text === 'late' || w.text === 'endclip' || w.text === '   '), false);

  // evaluateFrame wordIndex matches sorted array
  const frame = evaluateFrame(res.spec, makeRegistry(), 2.2);
  assert.ok(Array.isArray(frame.caption) && frame.caption.length === 1);
  assert.equal(frame.caption[0].wordIndex, 2);
  assert.equal(frame.caption[0].text, 'বিশ্ব');

  // Fixed notes reported
  assert.ok(res.fixed.some((f) => f.includes('Sorted caption words')));
  assert.ok(res.fixed.some((f) => f.includes('empty or invalid caption')));
  assert.ok(res.fixed.some((f) => f.includes('out-of-range start time')));
  assert.ok(res.fixed.some((f) => f.includes('overlapping caption')));
  assert.ok(res.fixed.some((f) => f.includes('shorter than')));
  assert.ok(res.fixed.some((f) => f.includes('to 40 characters')));

  // Idempotent on re-validate
  const reval = validateSpec(res.spec, makeRegistry());
  assert.equal(reval.ok, true);
  assert.deepEqual(reval.fixed, []);

  // Overlap leaving duration between 0.04s and 0.08s must still be idempotent
  const tightSpec = structuredClone(SAMPLE_ORBIT_CUBE);
  tightSpec.captions = {
    mode: 'words',
    words: [
      { t0: 1.0, t1: 1.5, text: 'a' },
      { t0: 1.06, t1: 1.4, text: 'b' },
    ],
  };
  const tightRes = validateSpec(tightSpec, makeRegistry());
  assert.equal(tightRes.ok, true);
  assert.deepEqual(tightRes.spec.captions.words[0], { t0: 1.0, t1: 1.06, text: 'a' });
  assert.deepEqual(validateSpec(tightRes.spec, makeRegistry()).fixed, []);

  // All words dropped keeps mode: 'words' and words: []
  const allDropped = structuredClone(SAMPLE_ORBIT_CUBE);
  allDropped.captions = {
    mode: 'words',
    words: [
      { t0: 0.2, t1: 0.5, text: '   ' },
      { t0: 9.0, t1: 9.5, text: 'past' },
    ],
  };
  const dropRes = validateSpec(allDropped, makeRegistry());
  assert.equal(dropRes.ok, true);
  assert.equal(dropRes.spec.captions.mode, 'words');
  assert.deepEqual(dropRes.spec.captions.words, []);
  assert.deepEqual(validateSpec(dropRes.spec, makeRegistry()).fixed, []);
});

test('F3.1 Defect 3: silent repairs are reported honestly and remain idempotent', () => {
  const reg = makeRegistry();
  const spec = structuredClone(SAMPLE_ORBIT_CUBE);
  spec.meta.planRef = 'p'.repeat(80);
  spec.scenes[0].beatId = 'b'.repeat(40);
  spec.scenes[0].transitionIn = { type: 'slide', dur: 0.3, dir: 'diagonal' };
  spec.scenes[0].background = { kind: 'radial', a: '#000' };
  spec.scenes[0].camera.roll = {
    keys: [
      { t: 3, v: 5, ease: 'unknownEase' },
      'bad-key',
      { t: 1, v: 0 },
    ],
  };
  spec.scenes[0].nodes.push({
    id: 'spinner',
    module: 'prim',
    props: { shape: 'box', size: [1, 1, 1], color: '#fff' },
    behaviors: [{ type: 'spin' }],
  });
  spec.captions = {
    mode: 'badMode',
    stylePreset: 's'.repeat(60),
    words: [{ t0: 0.5, t1: 0.9, text: '' }],
  };
  spec.assets = {
    ['a'.repeat(70)]: { kind: 'image', mime: 'image/png', bytes: 100, bogus: true },
  };

  const res = validateSpec(spec, reg);
  assert.equal(res.ok, true);
  assert.ok(res.fixed.some((f) => f.includes('Sorted keyframes')));
  assert.ok(res.fixed.some((f) => f.includes('Removed invalid ease "unknownEase"')));
  assert.ok(res.fixed.some((f) => f.includes('invalid keyframe')));
  assert.ok(res.fixed.some((f) => f.includes('Defaulted spin.axis to y')));
  assert.ok(res.fixed.some((f) => f.includes('Defaulted spin.rps to 0.25')));
  assert.ok(res.fixed.some((f) => f.includes('empty or invalid caption')));
  assert.ok(res.fixed.some((f) => f.includes('meta.planRef')));
  assert.ok(res.fixed.some((f) => f.includes('beatId')));
  assert.ok(res.fixed.some((f) => f.includes('transition dir')));
  assert.ok(res.fixed.some((f) => f.includes('background kind')));
  assert.ok(res.fixed.some((f) => f.includes('captions.mode')));
  assert.ok(res.fixed.some((f) => f.includes('captions.stylePreset')));
  assert.ok(res.fixed.some((f) => f.includes('Trimmed asset id')));
  assert.ok(res.fixed.some((f) => f.includes('bogus')));

  const reval = validateSpec(res.spec, reg);
  assert.equal(reval.ok, true);
  assert.deepEqual(reval.fixed, []);
});

