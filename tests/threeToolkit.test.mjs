import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';

import { SANDBOX_RUNTIME_API_SOURCE } from '../lib/codeVideo/runtimeHelpers.ts';
import { SANDBOX_THREE_TOOLKIT_SOURCE } from '../lib/three/toolkitSource.ts';
import { buildSandboxIframeHtml } from '../lib/codeVideo/sandboxHtml.ts';
import { validateGeneratedVideoCode } from '../lib/codeVideo/codeValidator.ts';
import {
  createThreeTestVideoCode,
  THREE_TEST_VIDEO_CODE_SOURCE,
} from '../lib/three/testScene.ts';

function createToolkitMockThree() {
  class Vec2 {
    constructor(x = 0, y = 0) {
      this.x = x;
      this.y = y;
    }
  }

  class Vec3 {
    constructor(x = 0, y = 0, z = 0) {
      this.x = x;
      this.y = y;
      this.z = z;
    }
    set(x, y, z) {
      this.x = x;
      this.y = y;
      this.z = z;
      return this;
    }
  }

  class Euler {
    constructor(x = 0, y = 0, z = 0) {
      this.x = x;
      this.y = y;
      this.z = z;
    }
    set(x, y, z) {
      this.x = x;
      this.y = y;
      this.z = z;
      return this;
    }
  }

  class Object3DBase {
    constructor() {
      this.name = '';
      this.children = [];
      this.position = new Vec3();
      this.rotation = new Euler();
      this.scale = new Vec3(1, 1, 1);
      this.scale.setScalar = (s) => {
        this.scale.set(s, s, s);
      };
      this.visible = true;
      this.castShadow = false;
      this.receiveShadow = false;
    }
    add(child) {
      if (child) this.children.push(child);
    }
    clear() {
      this.children.length = 0;
    }
    traverse(fn) {
      fn(this);
      for (const c of this.children) {
        if (c && typeof c.traverse === 'function') c.traverse(fn);
      }
    }
  }

  class Group extends Object3DBase {}

  class Scene extends Object3DBase {
    constructor() {
      super();
      this.background = null;
      this.fog = null;
      this.environment = null;
    }
  }

  class PerspectiveCamera extends Object3DBase {
    constructor(fov = 45, aspect = 0.5625, near = 0.1, far = 100) {
      super();
      this.fov = fov;
      this.aspect = aspect;
      this.near = near;
      this.far = far;
      this.lookTarget = { x: 0, y: 0, z: 0 };
    }
    updateProjectionMatrix() {}
    lookAt(v) {
      if (v) this.lookTarget = { x: v.x, y: v.y, z: v.z };
    }
  }

  class BufferGeometry {
    constructor(kind, triCount = 12) {
      this.kind = kind;
      this.disposed = false;
      this.index = { count: triCount * 3 };
      this.attributes = { position: { count: triCount * 3 } };
    }
    rotateX() { return this; }
    rotateY() { return this; }
    rotateZ() { return this; }
    center() { return this; }
    dispose() {
      this.disposed = true;
    }
  }

  class Shape {
    constructor(pts = []) {
      this.pts = pts;
      this.holes = [];
    }
    absarc() {}
  }

  class Path {
    absarc() {}
  }

  class CatmullRomCurve3 {
    constructor(points, closed) {
      this.points = points;
      this.closed = closed;
    }
  }

  class Material {
    constructor(opts = {}) {
      Object.assign(this, opts);
      this.emissiveIntensity = typeof opts.emissiveIntensity === 'number' ? opts.emissiveIntensity : 0;
      this.disposed = false;
    }
    dispose() {
      this.disposed = true;
    }
  }

  class CanvasTexture {
    constructor(canvas) {
      this.isTexture = true;
      this.canvas = canvas;
      this.repeat = { set() {} };
      this.needsUpdate = false;
      this.disposed = false;
    }
    dispose() {
      this.disposed = true;
    }
  }

  class Mesh extends Object3DBase {
    constructor(geometry, material) {
      super();
      this.isMesh = true;
      this.geometry = geometry;
      this.material = material;
    }
  }

  class DirectionalLight extends Object3DBase {
    constructor(color, intensity) {
      super();
      this.isLight = true;
      this.color = color;
      this.intensity = intensity;
      this.shadow = {
        mapSize: { width: 512, height: 512 },
        camera: { near: 0.5, far: 20, left: -5, right: 5, top: 5, bottom: -5 },
        bias: 0,
        normalBias: 0,
      };
    }
  }

  class HemisphereLight extends Object3DBase {
    constructor(sky, ground, intensity) {
      super();
      this.isLight = true;
      this.sky = sky;
      this.ground = ground;
      this.intensity = intensity;
    }
  }

  class GridHelper extends Object3DBase {
    constructor(size, divisions, c1, c2) {
      super();
      this.isLine = true;
      this.size = size;
      this.divisions = divisions;
      this.c1 = c1;
      this.c2 = c2;
      this.geometry = new BufferGeometry('grid', divisions * 4);
      this.material = new Material({});
    }
  }

  class RoomEnvironment {
    dispose() {}
  }

  class PMREMGenerator {
    fromScene() {
      const tex = { isTexture: true, disposed: false, dispose() { this.disposed = true; } };
      return { texture: tex, dispose() { tex.dispose(); } };
    }
    dispose() {}
  }

  class WebGLRenderer {
    constructor() {
      this.shadowMap = { enabled: false, type: 0 };
      this.info = { render: { calls: 0, triangles: 0 } };
    }
    getContext() {
      return { isContextLost: () => false };
    }
    setPixelRatio() {}
    setSize() {}
    render() {}
    dispose() {}
  }

  return {
    Scene,
    Group,
    PerspectiveCamera,
    Vector2: Vec2,
    Vector3: Vec3,
    Euler,
    Color: class { constructor(v) { this.v = v; } },
    Fog: class { constructor(c, n, f) { this.c = c; this.n = n; this.f = f; } },
    DirectionalLight,
    HemisphereLight,
    GridHelper,
    Shape,
    Path,
    CatmullRomCurve3,
    PlaneGeometry: class extends BufferGeometry { constructor() { super('plane', 2); } },
    BoxGeometry: class extends BufferGeometry { constructor() { super('box', 12); } },
    RoundedBoxGeometry: class extends BufferGeometry { constructor() { super('rounded-box', 96); } },
    SphereGeometry: class extends BufferGeometry { constructor(_r, wSegs = 16, hSegs = 12) { super('sphere', wSegs * Math.max(2, hSegs - 1) * 2); } },
    CylinderGeometry: class extends BufferGeometry { constructor(_rt, _rb, _h, segs = 24) { super('cylinder', segs * 4); } },
    LatheGeometry: class extends BufferGeometry { constructor(_pts, segs = 32) { super('lathe', segs * 8); } },
    ExtrudeGeometry: class extends BufferGeometry { constructor() { super('extrude', 64); } },
    TorusGeometry: class extends BufferGeometry { constructor() { super('torus', 128); } },
    TubeGeometry: class extends BufferGeometry { constructor(_c, segs = 32) { super('tube', segs * 12); } },
    MeshStandardMaterial: Material,
    MeshPhysicalMaterial: Material,
    MeshBasicMaterial: Material,
    CanvasTexture,
    Mesh,
    RoomEnvironment,
    PMREMGenerator,
    WebGLRenderer,
    RepeatWrapping: 1000,
    SRGBColorSpace: 'srgb',
    ACESFilmicToneMapping: 4,
    PCFSoftShadowMap: 2,
  };
}

function createToolkitHarness() {
  const MockThree = createToolkitMockThree();
  const overlayOps = [];
  const mockOverlayCtx = {
    canvas: { width: 720, height: 1280 },
    fillStyle: '#000',
    strokeStyle: '#000',
    globalAlpha: 1,
    save() {},
    restore() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    arc() {},
    fill() {},
    setTransform() {},
    createRadialGradient() { return { addColorStop() {} }; },
    createLinearGradient() { return { addColorStop() {} }; },
    fillRect(x, y, w, h) {
      overlayOps.push({ op: 'fillRect', x, y, w, h, alpha: this.globalAlpha });
    },
    fillText(t, x, y) {
      overlayOps.push({ op: 'fillText', t: String(t), x, y });
    },
    measureText(s) {
      return {
        width: String(s || '').length * 14,
        actualBoundingBoxLeft: 0,
        actualBoundingBoxRight: String(s || '').length * 14,
        actualBoundingBoxAscent: 20,
        actualBoundingBoxDescent: 6,
      };
    },
  };
  const mockOverlayState = { width: 720, height: 1280, fps: 30, frame: 30, t: 1.0, language: 'en' };

  const script = `
    ${SANDBOX_RUNTIME_API_SOURCE}
    ${SANDBOX_THREE_TOOLKIT_SOURCE}
    var __api = createVideoRuntimeApi(null);
    var __scene = new __Three.Scene();
    var __camera = new __Three.PerspectiveCamera(45, 720/1280, 0.1, 100);
    var __tk = createThreeToolkit(__Three, __Three, __api, {
      scene: __scene,
      camera: __camera,
      useRoomEnvironment: function() { return { isTexture: true }; },
      getRendererInfo: function() { return null; },
      getActiveOverlay: function() { return { ctx: __overlayCtx, state: __overlayState }; }
    });
    ({ tk: __tk.facade, dispose: __tk.dispose, scene: __scene, camera: __camera, api: __api });
  `;

  const res = vm.runInNewContext(script, {
    __Three: MockThree,
    __overlayCtx: mockOverlayCtx,
    __overlayState: mockOverlayState,
    Math,
  });

  return { ...res, MockThree, overlayOps, mockOverlayCtx, mockOverlayState };
}

test('1. cameraShot and shotSequence respect shot sizes, boundingRadius clamp, min 0.6s window, and determinism', () => {
  const { tk, camera } = createToolkitHarness();

  // Wide > medium > close > extreme-close distance order
  const wide = tk.cameraShot(0.5, { size: 'wide', move: 'static', boundingRadius: 1 });
  const med = tk.cameraShot(0.5, { size: 'medium', move: 'static', boundingRadius: 1 });
  const close = tk.cameraShot(0.5, { size: 'close', move: 'static', boundingRadius: 1 });
  const xclose = tk.cameraShot(0.5, { size: 'extreme-close', move: 'static', boundingRadius: 1 });
  assert.ok(wide.distance > med.distance);
  assert.ok(med.distance > close.distance);
  assert.ok(close.distance > xclose.distance);

  // Bounding radius clamp forces distance >= max(0.6, boundingRadius * 1.25)
  const clamped = tk.cameraShot(0.5, {
    size: 'extreme-close',
    distance: 0.2,
    boundingRadius: 2.0,
    move: 'push-in',
  });
  assert.ok(clamped.distance >= 2.5, `Expected >= 2.5m safe distance, got ${clamped.distance}`);

  // shotSequence enforces minimum 0.6s shot duration and determinism
  const shots = [
    { duration: 0.1, size: 'wide', move: 'orbit' },
    { duration: 0.2, size: 'close', move: 'handheld', transition: 'blend', blendDuration: 0.2 },
    { duration: 1.5, size: 'medium', move: 'push-in', transition: 'cut' },
  ];
  const rA = tk.shotSequence(0.65, shots);
  const posA = { x: camera.position.x, y: camera.position.y, z: camera.position.z, fov: camera.fov };
  assert.equal(rA.shotIndex, 1, 'First 0.1s shot must be clamped to >= 0.6s so t=0.65 enters shotIndex 1');

  tk.shotSequence(1.8, shots);
  const rB = tk.shotSequence(0.65, shots);
  const posB = { x: camera.position.x, y: camera.position.y, z: camera.position.z, fov: camera.fov };
  assert.deepEqual(posA, posB, 'Repeating shotSequence at identical t must be deterministic');
  assert.deepEqual(rA, rB);
});

test('2. parts.register, monotonic staggered explode, highlight, and budget enforcement work cleanly', () => {
  const { tk, scene, MockThree } = createToolkitHarness();

  const p1 = tk.build.roundedBox(1, 0.4, 1, 0.05, { position: [0, 0.2, 0] });
  const p2 = tk.build.lathe([[0.1, 0], [0.3, 0.5], [0.1, 1]], { position: [0, 0.8, 0] });
  scene.add(p1);
  scene.add(p2);

  tk.parts.register('base', p1, { explodeVector: [0, -0.5, 0], delay: 0 });
  tk.parts.register('top', p2, { explodeVector: [0, 1.5, 0.4], delay: 0.25 });

  assert.deepEqual(Array.from(tk.parts.list()), ['base', 'top']);

  tk.parts.explode(0);
  assert.equal(p2.position.y, 0.8);
  assert.equal(p2.position.z, 0);

  let prevY = p2.position.y;
  for (const step of [0.1, 0.3, 0.5, 0.7, 0.9, 1.0]) {
    tk.parts.explode(step);
    assert.ok(p2.position.y >= prevY - 1e-6, `Expected monotonic explode y at ${step}`);
    prevY = p2.position.y;
  }

  tk.parts.explode(1);
  assert.ok(Math.abs(p2.position.y - 2.3) < 1e-5);
  assert.ok(Math.abs(p2.position.z - 0.4) < 1e-5);
  assert.ok(Math.abs(p1.position.y - (-0.3)) < 1e-5);

  tk.parts.highlight('top', 1.2, { intensity: 1.5 });
  assert.ok(p2.material.emissiveIntensity > 0);
  assert.equal(p1.material.emissiveIntensity, 0);

  // Studio moods + materials + build helpers + finish
  tk.studio({ mood: 'neon', accent: '#22d3ee' });
  const wheel = tk.build.wheel({ spokes: 6 });
  const scatter = tk.build.scatter(5, 42, { width: 4, depth: 4 });
  const grid = tk.build.gridFloor({ size: 12, divisions: 12 });
  const cyl = tk.build.cylinderAxis(0.3, 1.0, { axis: 'x' });
  scene.add(wheel);
  scene.add(scatter);
  scene.add(grid);
  scene.add(cyl);

  const st = tk.stats();
  assert.ok(st.triangles > 0);
  assert.ok(st.drawCalls > 0);

  const okBudget = tk.budget();
  assert.equal(okBudget.ok, true);

  assert.throws(
    () => tk.budget({ maxTriangles: 5 }),
    /3D scene too heavy/i,
    'budget() must throw "3D scene too heavy" when limit exceeded'
  );

  const heavyGeo = new MockThree.BoxGeometry();
  heavyGeo.index.count = 600_000;
  scene.add(new MockThree.Mesh(heavyGeo, tk.materials.chrome()));
  assert.throws(() => tk.budget(), /3D scene too heavy/i);
});

test('3. finish() writes vignette/grain onto active overlay ctx without errors', () => {
  const { tk, overlayOps } = createToolkitHarness();
  const applied = tk.finish(1.2, { vignette: 0.4, grain: 0.2 });
  assert.equal(applied, true);
  assert.ok(overlayOps.some((o) => o.op === 'fillRect'));
});

test('4. T2 Studio 3D test scene validates cleanly, registers >= 8 parts, composites 2D overlay in sandbox VM, and adds 0 bytes to 2D sandbox', async () => {
  const testCode = createThreeTestVideoCode({ width: 720, height: 1280, fps: 30 });
  assert.equal(testCode.meta.totalDuration, 8);

  const validation = validateGeneratedVideoCode(THREE_TEST_VIDEO_CODE_SOURCE);
  assert.equal(validation.ok, true, `Validation failed: ${validation.errors.join('; ')}`);
  assert.equal(validation.mode, '3d');

  // Verify 2D sandbox HTML adds ZERO toolkit bytes
  const html2D = buildSandboxIframeHtml();
  assert.equal(html2D.includes('function createThreeToolkit'), false, '2D sandbox must not include toolkit definition');
  assert.equal(html2D.includes('STUDIO_MOODS'), false, '2D sandbox must not include studio presets');
  assert.equal(html2D.includes('shotSequence'), false);

  const mockThree = createToolkitMockThree();
  const mockBundle = 'globalThis.__JEXRA_THREE__ = globalThis.__MOCK_THREE__;';
  const html3D = buildSandboxIframeHtml({ threeBundleJs: mockBundle });
  assert.equal(html3D.includes('function createThreeToolkit'), true);

  const toolkitBytesAdded =
    Buffer.byteLength(html3D, 'utf8') -
    Buffer.byteLength(html2D, 'utf8') -
    Buffer.byteLength(`<script>\n${mockBundle}\n</script>\n`, 'utf8') -
    3; // surrounding newline spacing in threeToolkitBlock
  assert.ok(toolkitBytesAdded > 10_000);

  const listeners = new Map();
  const portMessages = [];
  const overlayTextDraws = [];
  let webglDrawImageCount = 0;

  const mock2DCtx = {
    canvas: { width: 720, height: 1280 },
    font: '700 32px Inter, sans-serif',
    fillStyle: '#ffffff',
    strokeStyle: '#ffffff',
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    save() {},
    restore() {},
    setTransform() {},
    clearRect() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    arc() {},
    fill() {},
    createRadialGradient() { return { addColorStop() {} }; },
    createLinearGradient() { return { addColorStop() {} }; },
    drawImage(src) {
      if (src && src.isWebglCanvas) webglDrawImageCount += 1;
    },
    fillRect() {},
    fillText(txt) {
      overlayTextDraws.push(String(txt));
    },
    measureText(s) {
      return {
        width: String(s || '').length * 14,
        actualBoundingBoxLeft: 0,
        actualBoundingBoxRight: String(s || '').length * 14,
        actualBoundingBoxAscent: 20,
        actualBoundingBoxDescent: 6,
      };
    },
  };

  const mockDocument = {
    head: { appendChild: () => {} },
    createElement: (tag) => {
      const el = {
        tagName: tag.toUpperCase(),
        width: 0,
        height: 0,
        isWebglCanvas: false,
        addEventListener: () => {},
        getContext: (kind) => {
          if (kind.includes('webgl')) {
            el.isWebglCanvas = true;
            return { isContextLost: () => false };
          }
          mock2DCtx.canvas = el;
          return mock2DCtx;
        },
      };
      return el;
    },
    fonts: { ready: Promise.resolve(), load: () => Promise.resolve([]) },
  };
  const mockWindow = {
    parent: { postMessage: () => {} },
    addEventListener: (type, fn) => {
      const arr = listeners.get(type) || [];
      arr.push(fn);
      listeners.set(type, arr);
    },
  };

  const vmCtx = vm.createContext({
    window: mockWindow,
    self: mockWindow,
    document: mockDocument,
    __MOCK_THREE__: mockThree,
    createImageBitmap: async (canvas) => ({
      width: canvas.width || 720,
      height: canvas.height || 1280,
      fromOverlayCanvas: !canvas.isWebglCanvas,
      close() {},
    }),
    performance: { now: () => 12 },
    setTimeout: () => 1,
    clearTimeout: () => {},
    Math,
    Date,
    Number,
    String,
    Boolean,
    Array,
    Object,
    JSON,
    Error,
    Promise,
    Map,
    Set,
    Function,
  });
  vmCtx.globalThis = vmCtx;

  const scriptMatches = Array.from(html3D.matchAll(/<script>([\s\S]*?)<\/script>/gi));
  for (const m of scriptMatches) {
    new vm.Script(m[1]).runInContext(vmCtx);
  }

  let nextResolve = null;
  const waitMsg = () => new Promise((r) => { nextResolve = r; });
  const mockPort = {
    onmessage: null,
    start() {},
    close() {},
    postMessage: (msg) => {
      portMessages.push(msg);
      if (nextResolve) {
        const fn = nextResolve;
        nextResolve = null;
        fn(msg);
      }
    },
  };

  for (const fn of listeners.get('message') || []) {
    fn({ data: { type: 'jexra-bind-port' }, ports: [mockPort] });
  }
  assert.equal(portMessages[0]?.type, 'sandbox-ready');

  const initP = waitMsg();
  mockPort.onmessage({
    data: { type: 'init', reqId: 1, code: validation.sanitizedCode, meta: testCode.meta },
  });
  const initMsg = await initP;
  assert.equal(initMsg?.type, 'init-ok', `3D toolkit init failed: ${initMsg?.message}`);

  for (const [idx, sec] of [0.5, 2.2, 4.0, 6.2].entries()) {
    const fP = waitMsg();
    mockPort.onmessage({
      data: { type: 'render', reqId: idx + 2, frameIndex: idx * 30, timeSec: sec, width: 720, height: 1280, duration: 8, fps: 30 },
    });
    const fMsg = await fP;
    assert.equal(fMsg?.type, 'frame', `3D render at t=${sec}s failed: ${fMsg?.message}`);
    assert.equal(fMsg.bitmap.fromOverlayCanvas, true, 'Frame with overlay() must composite onto 2D overlay canvas');
  }

  assert.equal(webglDrawImageCount, 4, 'Must draw WebGL canvas onto 2D overlay canvas each frame');
  assert.ok(overlayTextDraws.some((t) => t.includes('APEX') || t.includes('STUDIO')));

  mockPort.onmessage({ data: { type: 'dispose' } });
  await new Promise((r) => setTimeout(r, 10));
});

test('5. api.three.humanoid.create builds grounded stylized rig, respects adult/child proportions, caches geometry, and registers parts', () => {
  const { tk, scene } = createToolkitHarness();
  assert.equal(Object.isFrozen(tk.humanoid), true);

  const adult = tk.humanoid.create({
    name: 'hero',
    proportions: 'adult',
    skinColor: '#eab896',
    clothingColor: '#2563eb',
    pantsColor: '#1e293b',
    registerParts: true,
    position: [1, 0, -2],
  });
  scene.add(adult);

  assert.equal(adult.name, 'hero');
  assert.equal(adult.position.x, 1);
  assert.equal(adult.position.y, 0);
  assert.equal(adult.position.z, -2);

  // Non-enumerable frozen joints map
  assert.ok(adult.userData && adult.userData.joints, 'Expected userData.joints');
  assert.equal(Object.keys(adult.userData).includes('joints'), false, 'userData.joints must be non-enumerable');
  assert.equal(Object.isFrozen(adult.userData.joints), true);
  for (const key of [
    'root', 'hips', 'spine', 'neck', 'head',
    'leftShoulder', 'leftUpperArm', 'leftElbow', 'leftLowerArm', 'leftHand',
    'rightShoulder', 'rightUpperArm', 'rightElbow', 'rightLowerArm', 'rightHand',
    'leftHip', 'leftUpperLeg', 'leftKnee', 'leftLowerLeg', 'leftFoot',
    'rightHip', 'rightUpperLeg', 'rightKnee', 'rightLowerLeg', 'rightFoot',
  ]) {
    assert.ok(adult.userData.joints[key], `Missing joint "${key}"`);
  }

  // Approximate adult height (~1.75m) and triangle budget (~1,500–3,000 tris)
  const st = tk.stats();
  assert.ok(st.triangles >= 1500 && st.triangles <= 3000, `Expected 1500..3000 tris for 1 humanoid, got ${st.triangles}`);

  // Geometry caching between two adults
  const adult2 = tk.humanoid.create({ name: 'crowd' });
  assert.equal(
    adult.userData.joints.head.children[0].geometry,
    adult2.userData.joints.head.children[0].geometry,
    'Head geometry must be shared via getCachedGeometry'
  );

  // Child proportions: lower hip height and larger relative head-to-hip ratio
  const child = tk.humanoid.create({ proportions: 'child', height: 1 });
  assert.ok(child.userData.joints.hips.position.y < adult.userData.joints.hips.position.y);

  // Registered parts support explode()
  assert.ok(tk.parts.list().includes('hero_head'));
  assert.ok(tk.parts.list().includes('hero_leftArm'));
  const baseHeadY = adult.userData.joints.head.position.y;
  tk.parts.explode(1);
  assert.ok(adult.userData.joints.head.position.y > baseHeadY);
  tk.parts.reset();
  assert.ok(Math.abs(adult.userData.joints.head.position.y - baseHeadY) < 1e-6);
});

test('6. api.three.humanoid pose helpers and lookAt are deterministic, composable, seamless, and clamped', () => {
  const { tk } = createToolkitHarness();
  const fig = tk.humanoid.create({ position: [0, 0, 0] });
  const j = fig.userData.joints;

  // poseIdle determinism
  tk.humanoid.poseIdle(fig, 1.25);
  const idleSnapA = {
    hipsY: j.hips.position.y,
    spineX: j.spine.rotation.x,
    lArmZ: j.leftUpperArm.rotation.z,
  };
  tk.humanoid.poseIdle(fig, 4.7);
  tk.humanoid.poseIdle(fig, 1.25);
  assert.deepEqual(
    { hipsY: j.hips.position.y, spineX: j.spine.rotation.x, lArmZ: j.leftUpperArm.rotation.z },
    idleSnapA
  );

  // poseWalk seamless loop between cyclePhase 0 and 1
  tk.humanoid.poseWalk(fig, 0);
  const walk0 = {
    hipsY: j.hips.position.y,
    lLegX: j.leftUpperLeg.rotation.x,
    rLegX: j.rightUpperLeg.rotation.x,
    lKneeX: j.leftLowerLeg.rotation.x,
    lArmX: j.leftUpperArm.rotation.x,
  };
  tk.humanoid.poseWalk(fig, 1);
  assert.ok(Math.abs(j.hips.position.y - walk0.hipsY) < 1e-6);
  assert.ok(Math.abs(j.leftUpperLeg.rotation.x - walk0.lLegX) < 1e-6);
  assert.ok(Math.abs(j.rightUpperLeg.rotation.x - walk0.rLegX) < 1e-6);
  assert.ok(Math.abs(j.leftLowerLeg.rotation.x - walk0.lKneeX) < 1e-6);
  assert.ok(Math.abs(j.leftUpperArm.rotation.x - walk0.lArmX) < 1e-6);

  tk.humanoid.poseWalk(fig, 0.25);
  assert.notEqual(j.leftUpperLeg.rotation.x, walk0.lLegX);

  // poseWave layers cleanly on top of poseIdle without clobbering legs
  tk.humanoid.poseIdle(fig, 0.5);
  const idleLegX = j.leftUpperLeg.rotation.x;
  tk.humanoid.poseWave(fig, 0.5, { side: 'right' });
  assert.equal(j.leftUpperLeg.rotation.x, idleLegX, 'poseWave must preserve lower-body pose');
  assert.ok(j.rightUpperArm.rotation.z < -Math.PI * 0.5, 'Right arm must raise overhead for wave');

  // poseSit lowers hips and bends hips & knees
  tk.humanoid.poseSit(fig, 0);
  const standHipY = j.hips.position.y;
  tk.humanoid.poseSit(fig, 1);
  assert.ok(j.hips.position.y < standHipY * 0.7);
  assert.ok(j.leftUpperLeg.rotation.x < -1.0);
  assert.ok(j.leftLowerLeg.rotation.x > 1.0);

  // poseTurnHead clamps yaw (±60°) and pitch (±25°)
  tk.humanoid.poseTurnHead(fig, 10, -10);
  const totalYaw = j.neck.rotation.y + j.head.rotation.y;
  const totalPitch = j.neck.rotation.x + j.head.rotation.x;
  assert.ok(totalYaw <= 1.0473 && totalYaw >= 1.047);
  assert.ok(totalPitch >= -0.4364 && totalPitch <= -0.436);

  // posePoint supports named directions & vectors
  tk.humanoid.poseIdle(fig, 0);
  tk.humanoid.posePoint(fig, 'forward', 0.5);
  assert.ok(j.rightUpperArm.rotation.x < -1.0);
  tk.humanoid.posePoint(fig, [1, 0.5, 0.2], 0.5);
  assert.ok(j.leftUpperArm.rotation.x < -1.0);

  // poseNod loops seamlessly from 0 -> 1
  tk.humanoid.poseNod(fig, 0);
  const nodStart = j.head.rotation.x;
  tk.humanoid.poseNod(fig, 0.5);
  assert.ok(j.head.rotation.x > nodStart + 0.05);
  tk.humanoid.poseNod(fig, 1);
  assert.ok(Math.abs(j.head.rotation.x - nodStart) < 1e-6);

  // lookAt keeps figure upright while rotating Y toward target
  tk.humanoid.lookAt(fig, [3, 10, 0]);
  assert.ok(Math.abs(fig.rotation.y - Math.PI * 0.5) < 1e-5);
  assert.equal(fig.rotation.x, 0);
  assert.equal(fig.rotation.z, 0);
});

test('7. codeValidator flags static T-pose and orphaned humanoids softly while allowing valid animated humanoids', () => {
  const tPoseCode = `
var hero;
function setup3D(scene, camera, THREE, api) {
  api.three.studio({ mood: 'studio' });
  hero = api.three.humanoid.create({ name: 'hero' });
  scene.add(hero);
}
function update3D(t, state, api) {
  api.three.cameraShot(t, { size: 'medium', move: 'orbit' });
}
`;
  const softDefault = validateGeneratedVideoCode(tPoseCode);
  assert.equal(softDefault.ok, true, 'Default validator must keep ok=true so sandboxHost does not crash');
  assert.ok(softDefault.warnings.some((w) => /T-pose/i.test(w)));

  const softRepair = validateGeneratedVideoCode(tPoseCode, { softRepairWarnings: true });
  assert.equal(softRepair.ok, false, 'softRepairWarnings mode must route humanoid static warning to policyErrors');
  assert.ok((softRepair.policyErrors || []).some((w) => /T-pose/i.test(w)));

  const orphanedCode = `
var ghost;
function setup3D(scene, camera, THREE, api) {
  ghost = api.three.humanoid.create({ name: 'ghost' });
  api.three.humanoid.create({ name: 'bare' });
}
function update3D(t, state, api) {
  api.three.humanoid.poseIdle(ghost, t);
}
`;
  const orphanRes = validateGeneratedVideoCode(orphanedCode, { softRepairWarnings: true });
  assert.equal(orphanRes.ok, false);
  assert.ok(orphanRes.warnings.some((w) => /never added/i.test(w)));
  assert.ok(orphanRes.warnings.some((w) => /Bare api\.three\.humanoid\.create/i.test(w)));

  const validHumanoidCode = `
var walker;
function animateCast(t, api) {
  api.three.humanoid.poseWalk(walker, (t * 0.8) % 1);
  api.three.humanoid.poseWave(walker, api.clamp((t - 1) / 2, 0, 1));
}
function setup3D(scene, camera, THREE, api) {
  api.three.studio({ mood: 'daylight' });
  walker = api.three.humanoid.create({ proportions: 'adult', name: 'walker' });
  scene.add(walker);
}
function update3D(t, state, api) {
  animateCast(t, api);
  api.three.cameraShot(t, { size: 'medium', move: 'orbit' });
}
`;
  const validRes = validateGeneratedVideoCode(validHumanoidCode, { softRepairWarnings: true });
  assert.equal(validRes.ok, true, `Expected valid animated humanoid code to pass, got: ${validRes.errors.join('; ')}`);
  assert.deepEqual(validRes.warnings, []);
});

