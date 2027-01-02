import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  createRegistry,
  ENGINE_SAMPLES,
  evaluateFrame,
  evaluateSceneAt,
  registerCoreModules,
  SAMPLE_ORBIT_CUBE,
  SAMPLE_PRIMITIVES_GALLERY,
  SAMPLE_THREE_SCENE,
  SAMPLE_TRANSITIONS_DEMO,
  validateSpec,
} from '../lib/engine/index.ts';
import {
  applyFrameCamera,
  ASPECT_9_16,
  buildStudioEnvPixels,
  CAPTION_FONT_STACK,
  captionPopScale,
  createRendererRegistry,
  DEG2RAD,
  drawCaptions,
  ENV_HEIGHT,
  ENV_INTENSITY,
  ENV_WIDTH,
  FALLBACK_LIGHT_INTENSITY,
  fitFontSize,
  groundRendererDef,
  groupRendererDef,
  imageRendererDef,
  lightRendererDef,
  primRendererDef,
  QUALITY_TIERS,
  registerCoreRenderers,
  SceneGraphCache,
  shouldClearSceneCache,
  summarizeBenchmark,
  transitionParams,
} from '../lib/render3d/index.ts';

function makeEngineRegistry() {
  const r = createRegistry();
  registerCoreModules(r);
  return r;
}

function makeSpyContext(overrides = {}) {
  const geoCache = new Map();
  let geoFactoryCalls = 0;
  let shadowUsed = false;
  const diagnostics = [];
  const toonGrad = new THREE.DataTexture(new Uint8Array([92, 176, 255]), 3, 1, THREE.RedFormat);

  const ctx = {
    look: 'standard',
    quality: 'medium',
    assets: { getImage: () => null },
    camera: new THREE.PerspectiveCamera(40, ASPECT_9_16, 0.1, 200),
    shadowsEnabled: true,
    shadowMapSize: 1024,
    assetVersion: 0,
    allowShadowCaster() {
      if (shadowUsed) return false;
      shadowUsed = true;
      return true;
    },
    addDiagnostic(msg) {
      diagnostics.push(msg);
    },
    getGeometry(key, factory) {
      const hit = geoCache.get(key);
      if (hit) return hit;
      geoFactoryCalls += 1;
      const g = factory();
      geoCache.set(key, g);
      return g;
    },
    getToonGradient() {
      return toonGrad;
    },
    getOutlineMaterial(scale) {
      return new THREE.ShaderMaterial({
        uniforms: {
          uThickness: { value: 0.02 },
          uScale: { value: new THREE.Vector3(scale[0], scale[1], scale[2]) },
          uColor: { value: new THREE.Color('#0b0b10') },
        },
      });
    },
    ...overrides,
  };

  return {
    ctx,
    diagnostics,
    geoCache,
    getGeoFactoryCalls: () => geoFactoryCalls,
    disposeShared() {
      for (const g of geoCache.values()) g.dispose();
      toonGrad.dispose();
    },
  };
}

// ---------- Part A: evaluateSceneAt parity ----------

test('evaluateSceneAt matches evaluateFrame on non-transition frames and omits transition', () => {
  const reg = makeEngineRegistry();

  const samples = [
    { spec: SAMPLE_ORBIT_CUBE, times: [0, 1.5, 3, 5.9] },
    { spec: SAMPLE_THREE_SCENE, times: [0.2, 2.0, 5.5, 9.5] },
  ];

  for (const { spec, times } of samples) {
    for (const t of times) {
      const full = evaluateFrame(spec, reg, t);
      assert.equal(full.transition, undefined);
      const local = evaluateSceneAt(spec, reg, full.sceneIndex, full.localT);
      assert.equal(local.transition, undefined);
      assert.deepEqual(local, full);
    }
  }

  // During transition, evaluateSceneAt still omits transition field
  const duringTr = evaluateFrame(SAMPLE_THREE_SCENE, reg, 4.3);
  assert.ok(duringTr.transition);
  const frozenOut = evaluateSceneAt(
    SAMPLE_THREE_SCENE,
    reg,
    duringTr.transition.fromScene,
    SAMPLE_THREE_SCENE.scenes[duringTr.transition.fromScene].dur
  );
  assert.equal(frozenOut.transition, undefined);
  assert.equal(frozenOut.sceneIndex, 0);
  assert.equal(frozenOut.localT, SAMPLE_THREE_SCENE.scenes[0].dur);
});

// ---------- Part H: Samples ----------

test('ENGINE_SAMPLES contains 5 entries and all 4 valid samples pass with 0 fixes deterministically', () => {
  const reg = makeEngineRegistry();
  assert.equal(ENGINE_SAMPLES.length, 5);

  const ids = ENGINE_SAMPLES.map((s) => s.id);
  assert.ok(ids.includes('orbit_cube'));
  assert.ok(ids.includes('three_scene'));
  assert.ok(ids.includes('primitives_gallery'));
  assert.ok(ids.includes('transitions_demo'));

  const validSamples = [
    SAMPLE_ORBIT_CUBE,
    SAMPLE_THREE_SCENE,
    SAMPLE_PRIMITIVES_GALLERY,
    SAMPLE_TRANSITIONS_DEMO,
  ];

  for (const sample of validSamples) {
    const r1 = validateSpec(sample, reg);
    const r2 = validateSpec(sample, reg);
    assert.equal(r1.ok, true, `${sample.meta.id} should be valid: ${JSON.stringify(r1.issues)}`);
    assert.equal(r1.fixed.length, 0, `${sample.meta.id} expected 0 fixes, got: ${r1.fixed.join('; ')}`);
    assert.deepEqual(r1.spec, r2.spec, `${sample.meta.id} must validate deterministically`);
  }
});

// ---------- Part B: QUALITY_TIERS ----------

test('QUALITY_TIERS matches F4 resolution, shadow, MSAA, and bloom contract', () => {
  assert.equal(QUALITY_TIERS.low.width, 540);
  assert.equal(QUALITY_TIERS.low.height, 960);
  assert.equal(QUALITY_TIERS.low.shadows, false);
  assert.equal(QUALITY_TIERS.low.bloom, false);

  assert.equal(QUALITY_TIERS.medium.width, 720);
  assert.equal(QUALITY_TIERS.medium.height, 1280);
  assert.equal(QUALITY_TIERS.medium.shadows, true);
  assert.equal(QUALITY_TIERS.medium.shadowMapSize, 1024);

  assert.equal(QUALITY_TIERS.high.width, 1080);
  assert.equal(QUALITY_TIERS.high.height, 1920);
  assert.equal(QUALITY_TIERS.high.shadows, true);
  assert.equal(QUALITY_TIERS.high.shadowMapSize, 2048);
  assert.equal(QUALITY_TIERS.high.msaaSamples, 4);
});

// ---------- Part C: transitionParams ----------

test('transitionParams covers all transition types and directions at 0, 0.5, 1', () => {
  const dirs = ['l', 'r', 'u', 'd'];

  // Cut
  const cutMid = transitionParams('cut', 0.5);
  assert.equal(cutMid.mode, 0);
  assert.equal(cutMid.outAlpha, 0);
  assert.equal(cutMid.inAlpha, 1);

  // Fade
  assert.equal(transitionParams('fade', 0).outAlpha, 1);
  assert.equal(transitionParams('fade', 0).inAlpha, 0);
  assert.ok(Math.abs(transitionParams('fade', 0.5).outAlpha - 0.5) < 1e-6);
  assert.ok(Math.abs(transitionParams('fade', 0.5).inAlpha - 0.5) < 1e-6);
  assert.equal(transitionParams('fade', 1).outAlpha, 0);
  assert.equal(transitionParams('fade', 1).inAlpha, 1);

  // Zoom
  const zoom0 = transitionParams('zoom', 0);
  const zoomMid = transitionParams('zoom', 0.5);
  const zoom1 = transitionParams('zoom', 1);
  assert.equal(zoom0.outScale, 1);
  assert.ok(zoomMid.outScale > 1 && zoomMid.outScale < 1.6);
  assert.equal(zoom1.outScale, 1.6);
  assert.ok(zoom1.inScale < zoom0.inScale);
  assert.equal(zoom1.inScale, 1);

  // Slide across all 4 dirs
  for (const dir of dirs) {
    const s0 = transitionParams('slide', 0, dir);
    const sMid = transitionParams('slide', 0.5, dir);
    const s1 = transitionParams('slide', 1, dir);
    assert.deepEqual(s0.outOffset, [0, 0]);
    assert.deepEqual(s1.inOffset, [0, 0]);
    // Midpoint offsets must be non-zero and opposite sign along active axis
    const mag = Math.hypot(sMid.outOffset[0], sMid.outOffset[1]);
    assert.ok(Math.abs(mag - 0.5) < 1e-6, `slide ${dir} midpoint offset magnitude`);
    if (dir === 'l') assert.ok(sMid.outOffset[0] < 0 && sMid.inOffset[0] > 0);
    if (dir === 'r') assert.ok(sMid.outOffset[0] > 0 && sMid.inOffset[0] < 0);
    if (dir === 'u') assert.ok(sMid.outOffset[1] > 0 && sMid.inOffset[1] < 0);
    if (dir === 'd') assert.ok(sMid.outOffset[1] < 0 && sMid.inOffset[1] > 0);
  }

  // Wipe across all 4 dirs
  for (const dir of dirs) {
    const w0 = transitionParams('wipe', 0, dir);
    const wMid = transitionParams('wipe', 0.5, dir);
    const w1 = transitionParams('wipe', 1, dir);
    assert.equal(w0.mode, 4);
    assert.equal(w0.eased, 0);
    assert.ok(Math.abs(wMid.eased - 0.5) < 1e-6);
    assert.equal(w1.eased, 1);
    assert.ok(w1.wipeEdge > 0);
  }

  // Clamping out-of-range progress
  assert.equal(transitionParams('fade', -2).rawProgress, 0);
  assert.equal(transitionParams('fade', 5).rawProgress, 1);
});

// ---------- Part C: applyFrameCamera + frustum centroid sanity ----------

test('applyFrameCamera applies FOV, aspect, position, target orientation, and roll', () => {
  const cam = new THREE.PerspectiveCamera(60, 1, 0.1, 200);
  applyFrameCamera(
    cam,
    { pos: [0, 1, 5], target: [0, 1, 0], fovDeg: 40, roll: 0 },
    ASPECT_9_16
  );

  assert.equal(cam.fov, 40);
  assert.ok(Math.abs(cam.aspect - ASPECT_9_16) < 1e-6);
  assert.deepEqual(cam.position.toArray(), [0, 1, 5]);

  const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.quaternion);
  assert.ok(Math.abs(dir.z + 1) < 1e-5);
  assert.ok(Math.abs(dir.x) < 1e-5 && Math.abs(dir.y) < 1e-5);

  // With roll = 90 deg, camera up vector rotates sideways
  const upBefore = new THREE.Vector3(0, 1, 0).applyQuaternion(cam.quaternion);
  applyFrameCamera(
    cam,
    { pos: [0, 1, 5], target: [0, 1, 0], fovDeg: 40, roll: 90 },
    ASPECT_9_16
  );
  const upAfter = new THREE.Vector3(0, 1, 0).applyQuaternion(cam.quaternion);
  assert.ok(Math.abs(upBefore.dot(upAfter)) < 1e-4, '90 deg roll should rotate up orthogonally');
});

test('All valid samples keep their visible prim centroid inside the 9:16 frustum at scene midpoints', () => {
  const reg = makeEngineRegistry();
  const cam = new THREE.PerspectiveCamera(40, ASPECT_9_16, 0.1, 200);
  const samples = [
    SAMPLE_ORBIT_CUBE,
    SAMPLE_THREE_SCENE,
    SAMPLE_PRIMITIVES_GALLERY,
    SAMPLE_TRANSITIONS_DEMO,
  ];

  for (const spec of samples) {
    for (let sIdx = 0; sIdx < spec.scenes.length; sIdx += 1) {
      const sc = spec.scenes[sIdx];
      const frame = evaluateSceneAt(spec, reg, sIdx, sc.dur * 0.5);
      applyFrameCamera(cam, frame.camera, ASPECT_9_16);

      // Compute world positions for nodes (accounting for parentId chain)
      const byId = new Map(frame.nodes.map((n) => [n.id, n]));
      const worldPos = (node) => {
        const v = new THREE.Vector3(node.pos[0], node.pos[1], node.pos[2]);
        let pId = node.parentId;
        while (pId) {
          const p = byId.get(pId);
          if (!p) break;
          v.x *= p.scale[0];
          v.y *= p.scale[1];
          v.z *= p.scale[2];
          v.applyEuler(new THREE.Euler(p.rotDeg[0] * DEG2RAD, p.rotDeg[1] * DEG2RAD, p.rotDeg[2] * DEG2RAD, 'XYZ'));
          v.x += p.pos[0];
          v.y += p.pos[1];
          v.z += p.pos[2];
          pId = p.parentId;
        }
        return v;
      };

      const prims = frame.nodes.filter((n) => n.visible && n.module === 'prim');
      assert.ok(prims.length > 0, `${spec.meta.id}/${sc.id} must have visible prim nodes`);

      const centroid = new THREE.Vector3();
      for (const n of prims) centroid.add(worldPos(n));
      centroid.divideScalar(prims.length);

      const ndc = centroid.clone().project(cam);
      assert.ok(Math.abs(ndc.x) < 1, `${spec.meta.id}/${sc.id} centroid NDC x=${ndc.x.toFixed(3)} out of bounds`);
      assert.ok(Math.abs(ndc.y) < 1, `${spec.meta.id}/${sc.id} centroid NDC y=${ndc.y.toFixed(3)} out of bounds`);
      assert.ok(ndc.z >= -1 && ndc.z <= 1, `${spec.meta.id}/${sc.id} centroid NDC z=${ndc.z.toFixed(3)} behind/clipped`);
    }
  }
});

// ---------- Part D: RendererRegistry & SceneGraphCache ----------

test('RendererRegistry handles unknown modules without throwing and supports pack registration', () => {
  const reg = createRendererRegistry();
  registerCoreRenderers(reg);

  assert.equal(reg.has('prim'), true);
  assert.equal(reg.has('missing.pack_node'), false);
  assert.equal(reg.get('missing.pack_node'), undefined);

  let created = 0;
  reg.register('fake.widget', {
    create() {
      created += 1;
      return new THREE.Group();
    },
    update() {},
    dispose() {},
  });

  assert.equal(reg.has('fake.widget'), true);
  const def = reg.get('fake.widget');
  assert.ok(def);
  def.create(
    { id: 'w1', parentId: null, module: 'fake.widget', props: {}, pos: [0, 0, 0], rotDeg: [0, 0, 0], scale: [1, 1, 1], visible: true },
    makeSpyContext().ctx
  );
  assert.equal(created, 1);
});

test('SceneGraphCache keeps at most 3 entries and evicts LRU in order', () => {
  const evicted = [];
  const cache = new SceneGraphCache(3, (val, key) => evicted.push(`${key}:${val}`));

  cache.set('s0', 'A');
  cache.set('s1', 'B');
  cache.set('s2', 'C');
  assert.equal(cache.size, 3);
  assert.deepEqual(evicted, []);

  // Touch s0 so s1 becomes oldest
  assert.equal(cache.get('s0'), 'A');
  cache.set('s3', 'D');
  assert.equal(cache.size, 3);
  assert.deepEqual(evicted, ['s1:B']);
  assert.equal(cache.get('s1'), undefined);
  assert.equal(cache.get('s2'), 'C');

  cache.clear();
  assert.equal(cache.size, 0);
  assert.equal(evicted.length, 4);
});

// ---------- Part D: Core node builders create/update/dispose ----------

test('Core node builders apply transforms in radians, share geometry cache, obey visibility, and dispose materials', () => {
  const spy = makeSpyContext();
  const baseNode = {
    id: 'p1',
    parentId: null,
    module: 'prim',
    props: { shape: 'box', size: [1, 2, 1], color: '#f59e0b', outline: true, segments: 12 },
    pos: [1, 2, 3],
    rotDeg: [0, 90, 0],
    scale: [1.5, 1.5, 1.5],
    visible: true,
  };

  const obj1 = primRendererDef.create(baseNode, spy.ctx);
  const obj2 = primRendererDef.create({ ...baseNode, id: 'p2', props: { ...baseNode.props, outline: false } }, spy.ctx);

  // Geometry cache reused across identical prim shape+segments
  assert.equal(spy.getGeoFactoryCalls(), 1);
  assert.ok(Math.abs(obj1.rotation.y - Math.PI / 2) < 1e-6);
  assert.equal(obj1.visible, true);

  // Update transforms and visibility
  primRendererDef.update(obj1, { ...baseNode, visible: false, rotDeg: [45, 0, 0] }, spy.ctx);
  assert.equal(obj1.visible, false);
  assert.ok(Math.abs(obj1.rotation.x - Math.PI / 4) < 1e-6);

  // Track material dispose count
  let matDisposed = 0;
  const origMeshMat = obj1.userData.mesh.material;
  const origOutMat = obj1.userData.outline.material;
  const wrapDispose = (m) => {
    const fn = m.dispose.bind(m);
    m.dispose = () => {
      matDisposed += 1;
      fn();
    };
  };
  wrapDispose(origMeshMat);
  wrapDispose(origOutMat);

  primRendererDef.dispose(obj1);
  primRendererDef.dispose(obj2);
  assert.equal(matDisposed, 2);

  // Light single shadow-caster rule
  const l1 = lightRendererDef.create(
    { id: 'l1', parentId: null, module: 'light', props: { kind: 'dir', color: '#ffffff', intensity: 2, castShadow: true }, pos: [2, 4, 3], rotDeg: [0, 0, 0], scale: [1, 1, 1], visible: true },
    spy.ctx
  );
  const l2 = lightRendererDef.create(
    { id: 'l2', parentId: null, module: 'light', props: { kind: 'point', color: '#ffffff', intensity: 1, castShadow: true }, pos: [-2, 3, 2], rotDeg: [0, 0, 0], scale: [1, 1, 1], visible: true },
    spy.ctx
  );
  assert.equal(l1.userData.light.castShadow, true);
  assert.equal(l2.userData.light.castShadow, false);
  lightRendererDef.dispose(l1);
  lightRendererDef.dispose(l2);

  // Group hierarchy + Ground + Image placeholder dispose
  const grp = groupRendererDef.create(
    { id: 'g1', parentId: null, module: 'group', props: {}, pos: [0, 1, 0], rotDeg: [0, 0, 0], scale: [1, 1, 1], visible: true },
    spy.ctx
  );
  const gnd = groundRendererDef.create(
    { id: 'gnd', parentId: null, module: 'ground', props: { color: '#1e293b', size: [10, 10], grid: true }, pos: [0, 0, 0], rotDeg: [0, 0, 0], scale: [1, 1, 1], visible: true },
    spy.ctx
  );
  const img = imageRendererDef.create(
    { id: 'img', parentId: 'g1', module: 'image', props: { assetId: 'missing', size: [2, 2], billboard: false }, pos: [0, 0, 0], rotDeg: [0, 0, 0], scale: [1, 1, 1], visible: true },
    spy.ctx
  );
  grp.add(img);
  assert.equal(grp.children.length, 1);
  assert.equal(img.userData.hasTexture, false);

  groundRendererDef.dispose(gnd);
  imageRendererDef.dispose(img);
  groupRendererDef.dispose(grp);
  spy.disposeShared();
});

// ---------- Part E: Captions ----------

test('fitFontSize shrinks long text and captionPopScale pops then settles to 1.0', () => {
  const measure = (px) => px * 10; // fake 10px per unit font size
  const fitShort = fitFontSize(measure, 'Hi', 80, 1000);
  assert.equal(fitShort, 80);

  const fitLong = fitFontSize(measure, 'A very long caption word', 80, 400);
  assert.ok(fitLong <= 40, `Expected <= 40, got ${fitLong}`);
  assert.ok(measure(fitLong) <= 400);

  assert.ok(Math.abs(captionPopScale(0) - 0.85) < 1e-6);
  // Mid-pop overshoots above 1.0 due to outBack
  const peak = captionPopScale(0.22);
  assert.ok(peak > 0.99, `Expected near/above 1.0 overshoot, got ${peak}`);
  assert.equal(captionPopScale(0.3), 1);
  assert.equal(captionPopScale(0.9), 1);
});

test('drawCaptions clears overlay, sets Bengali font stack and direction=ltr, and falls back for unknown preset', () => {
  const calls = [];
  const fakeCtx = {
    direction: 'ltr',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    lineJoin: 'miter',
    miterLimit: 10,
    font: '',
    lineWidth: 1,
    strokeStyle: '',
    fillStyle: '',
    clearRect(...args) {
      calls.push(['clearRect', ...args]);
    },
    save() {
      calls.push(['save']);
    },
    restore() {
      calls.push(['restore']);
    },
    translate(...args) {
      calls.push(['translate', ...args]);
    },
    scale(...args) {
      calls.push(['scale', ...args]);
    },
    measureText(txt) {
      return { width: txt.length * 16 };
    },
    strokeText(txt) {
      calls.push(['strokeText', txt]);
    },
    fillText(txt) {
      calls.push(['fillText', txt]);
    },
  };

  drawCaptions(
    fakeCtx,
    [{ text: 'বিশ্ব', wordIndex: 0, progress: 0.5 }],
    { width: 720, height: 1280, preset: 'nonexistent_preset' }
  );

  assert.deepEqual(calls[0], ['clearRect', 0, 0, 720, 1280]);
  assert.equal(fakeCtx.direction, 'ltr');
  assert.ok(fakeCtx.font.includes(CAPTION_FONT_STACK));
  assert.ok(calls.some((c) => c[0] === 'strokeText' && c[1] === 'বিশ্ব'));
  assert.ok(calls.some((c) => c[0] === 'fillText' && c[1] === 'বিশ্ব'));

  // Empty caption list only clears
  calls.length = 0;
  drawCaptions(fakeCtx, undefined, { width: 720, height: 1280 });
  assert.deepEqual(calls, [['clearRect', 0, 0, 720, 1280]]);
});

// ---------- F4.1 Defect 2: summarizeBenchmark ----------

test('summarizeBenchmark computes exact avg, median, p95, max, fps, and export estimate safely', () => {
  // Empty input safety
  const empty = summarizeBenchmark([], 125);
  assert.deepEqual(empty, {
    count: 0,
    warmupMs: 125,
    avgMs: 0,
    medianMs: 0,
    p95Ms: 0,
    maxMs: 0,
    achievableFps: 0,
    estExportRenderSec: 0,
  });

  // Known even-length array 1..20 (sum = 210, avg = 10.5, median = 10.5, p95 = 19, max = 20)
  const arr = Array.from({ length: 20 }, (_, i) => i + 1);
  const res = summarizeBenchmark(arr, 420);
  assert.equal(res.count, 20);
  assert.equal(res.warmupMs, 420);
  assert.equal(res.avgMs, 10.5);
  assert.equal(res.medianMs, 10.5);
  assert.equal(res.p95Ms, 19);
  assert.equal(res.maxMs, 20);
  assert.ok(Math.abs(res.achievableFps - 1000 / 10.5) < 1e-6);
  assert.ok(Math.abs(res.estExportRenderSec - (1800 * 10.5) / 1000) < 1e-6);

  // Odd-length unsorted array with invalid entries filtered out
  const odd = summarizeBenchmark([50, 10, Number.NaN, 20, -5, Number.POSITIVE_INFINITY], -10);
  assert.equal(odd.warmupMs, 0);
  assert.equal(odd.count, 4); // [0, 10, 20, 50]
  assert.equal(odd.avgMs, 20);
  assert.equal(odd.medianMs, 15);
  assert.equal(odd.maxMs, 50);
});

// ---------- F4.1 Defect 3: procedural studio environment ----------

test('buildStudioEnvPixels is deterministic, sized correctly, matches top/bottom colors, and adds softbox', () => {
  assert.equal(ENV_INTENSITY, 0.5);
  assert.equal(FALLBACK_LIGHT_INTENSITY, 0.6);

  const p1 = buildStudioEnvPixels();
  const p2 = buildStudioEnvPixels();
  assert.equal(p1.length, ENV_WIDTH * ENV_HEIGHT * 4);
  assert.deepEqual(p1, p2);

  // Bottom row (y = 0) far from softbox -> #475569 (71, 85, 105, 255)
  const bIdx = (0 * ENV_WIDTH + Math.floor(ENV_WIDTH * 0.8)) * 4;
  assert.equal(p1[bIdx], 0x47);
  assert.equal(p1[bIdx + 1], 0x55);
  assert.equal(p1[bIdx + 2], 0x69);
  assert.equal(p1[bIdx + 3], 255);

  // Top row (y = ENV_HEIGHT - 1) far from softbox -> #f8fafc (248, 250, 252, 255)
  const tIdx = ((ENV_HEIGHT - 1) * ENV_WIDTH + Math.floor(ENV_WIDTH * 0.8)) * 4;
  assert.equal(p1[tIdx], 0xf8);
  assert.equal(p1[tIdx + 1], 0xfa);
  assert.equal(p1[tIdx + 2], 0xfc);
  assert.equal(p1[tIdx + 3], 255);

  // Upper-left softbox region is brighter than opposite side on same row
  const sRow = Math.round(0.78 * (ENV_HEIGHT - 1));
  const softX = Math.round(0.28 * (ENV_WIDTH - 1));
  const farX = Math.round(0.78 * (ENV_WIDTH - 1));
  const sIdx = (sRow * ENV_WIDTH + softX) * 4;
  const fIdx = (sRow * ENV_WIDTH + farX) * 4;
  const sLum = p1[sIdx] + p1[sIdx + 1] + p1[sIdx + 2];
  const fLum = p1[fIdx] + p1[fIdx + 1] + p1[fIdx + 2];
  assert.ok(sLum > fLum, `Expected softbox lum (${sLum}) > opposite side lum (${fLum})`);
});

// ---------- F4.1 Defect 4: billboard faces current camera pose ----------

test('billboard image node matches the camera pose applied before update', () => {
  const spy = makeSpyContext();
  const node = {
    id: 'bb',
    parentId: null,
    module: 'image',
    props: { assetId: 'missing', size: [1, 1], billboard: true },
    pos: [0, 1, 0],
    rotDeg: [0, 0, 0],
    scale: [1, 1, 1],
    visible: true,
  };

  // Pose A: front camera
  applyFrameCamera(
    spy.ctx.camera,
    { pos: [0, 1, 4], target: [0, 1, 0], fovDeg: 40, roll: 0 },
    ASPECT_9_16
  );
  const obj = imageRendererDef.create(node, spy.ctx);
  assert.ok(obj.quaternion.angleTo(spy.ctx.camera.quaternion) < 1e-6);

  // Pose B: side/elevated camera with roll
  applyFrameCamera(
    spy.ctx.camera,
    { pos: [3, 2.5, 2], target: [0, 1, 0], fovDeg: 40, roll: 12 },
    ASPECT_9_16
  );
  const qA = obj.quaternion.clone();
  imageRendererDef.update(obj, node, spy.ctx);
  assert.ok(obj.quaternion.angleTo(spy.ctx.camera.quaternion) < 1e-6);
  assert.ok(obj.quaternion.angleTo(qA) > 0.1, 'Billboard must rotate to match updated camera pose');

  imageRendererDef.dispose(obj);
  spy.disposeShared();
});

test('shouldClearSceneCache keeps cache for edit/caption/audio updates and clears on scene graph changes', () => {
  const base = SAMPLE_THREE_SCENE;
  assert.equal(shouldClearSceneCache(null, base), true);
  assert.equal(shouldClearSceneCache(base, base), false);

  assert.equal(
    shouldClearSceneCache(base, {
      ...base,
      edit: { clips: [{ id: 'c1', sceneId: base.scenes[0].id, in: 0, out: 2 }] },
    }),
    false
  );
  assert.equal(
    shouldClearSceneCache(base, {
      ...base,
      captions: { mode: 'words', words: [{ t0: 0, t1: 1, text: 'Updated' }] },
    }),
    false
  );
  assert.equal(
    shouldClearSceneCache(base, {
      ...base,
      audio: { voice: { assetId: 'v1', gain: 1, offsetSec: 0 } },
    }),
    false
  );

  assert.equal(shouldClearSceneCache(base, { ...base, scenes: [...base.scenes] }), true);
  assert.equal(shouldClearSceneCache(base, { ...base, palette: { ...base.palette } }), true);
  assert.equal(shouldClearSceneCache(base, { ...base, assets: {} }), true);
  assert.equal(
    shouldClearSceneCache(base, { ...base, meta: { ...base.meta, seed: base.meta.seed + 1 } }),
    true
  );
  assert.equal(
    shouldClearSceneCache(base, {
      ...base,
      meta: { ...base.meta, width: base.meta.width === 1080 ? 720 : 1080 },
    }),
    true
  );
});

