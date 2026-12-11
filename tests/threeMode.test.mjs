import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';

import {
  detectVideoCodeMode,
  isThreeVideoCode,
  validateGeneratedVideoCode,
} from '../lib/codeVideo/codeValidator.ts';
import { buildSandboxIframeHtml } from '../lib/codeVideo/sandboxHtml.ts';
import {
  THREE_SANDBOX_BUNDLE_BYTES,
  THREE_SANDBOX_BUNDLE_JS,
} from '../lib/three/threeSandboxBundle.ts';
import {
  checkThreeCapability,
  clearThreeCapabilityCache,
} from '../lib/three/capability.ts';
import { runHeadlessCodeSmokeTest } from '../lib/codeVideo/headlessEvaluator.ts';
import {
  createThreeTestVideoCode,
  THREE_TEST_VIDEO_CODE_SOURCE,
} from '../lib/three/testScene.ts';

function createMockThreeSandboxEnv({ failWebGL = false } = {}) {
  const renderedSnapshots = [];
  let contextLost = false;
  let rendererDisposeCount = 0;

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
  }

  class Object3DBase {
    constructor() {
      this.children = [];
      this.position = new Vec3();
      this.rotation = new Euler();
      this.castShadow = false;
      this.receiveShadow = false;
    }
    add(child) {
      this.children.push(child);
    }
    clear() {
      this.children.length = 0;
    }
    traverse(fn) {
      fn(this);
      for (const ch of this.children) {
        if (ch && typeof ch.traverse === 'function') ch.traverse(fn);
      }
    }
  }

  class Scene extends Object3DBase {
    constructor() {
      super();
      this.background = null;
      this.fog = null;
      this.environment = null;
    }
  }

  class PerspectiveCamera extends Object3DBase {
    constructor(fov, aspect, near, far) {
      super();
      this.fov = fov;
      this.aspect = aspect;
      this.near = near;
      this.far = far;
      this.targetLook = null;
    }
    updateProjectionMatrix() {}
    lookAt(v) {
      this.targetLook = v ? { x: v.x, y: v.y, z: v.z } : null;
    }
  }

  class Geometry {
    constructor(kind) {
      this.kind = kind;
      this.disposed = false;
    }
    dispose() {
      this.disposed = true;
    }
  }

  class Material {
    constructor(opts = {}) {
      this.opts = opts;
      this.disposed = false;
    }
    dispose() {
      this.disposed = true;
    }
  }

  class Mesh extends Object3DBase {
    constructor(geometry, material) {
      super();
      this.geometry = geometry;
      this.material = material;
    }
  }

  class DirectionalLight extends Object3DBase {
    constructor(color, intensity) {
      super();
      this.color = color;
      this.intensity = intensity;
      this.shadow = {
        mapSize: { width: 512, height: 512 },
        camera: { near: 0.5, far: 20, left: -5, right: 5, top: 5, bottom: -5 },
        bias: 0,
      };
    }
  }

  class HemisphereLight extends Object3DBase {}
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
      this.outputColorSpace = 'srgb';
      this.toneMapping = 0;
      this.toneMappingExposure = 1;
      this.size = { w: 0, h: 0 };
    }
    getContext() {
      return failWebGL ? null : { isContextLost: () => contextLost };
    }
    setPixelRatio() {}
    setSize(w, h) {
      this.size = { w, h };
    }
    render(scene, camera) {
      const camPos = { x: camera.position.x, y: camera.position.y, z: camera.position.z };
      const meshes = scene.children.filter((c) => c instanceof Mesh).map((m) => ({
        y: m.position.y,
        rotY: m.rotation.y,
      }));
      renderedSnapshots.push({ camPos, meshes });
    }
    dispose() {
      rendererDisposeCount += 1;
    }
  }

  const mockThree = {
    Scene,
    PerspectiveCamera,
    Vector3: Vec3,
    Color: class { constructor(v) { this.v = v; } },
    Fog: class { constructor(c, n, f) { this.c = c; this.n = n; this.f = f; } },
    DirectionalLight,
    HemisphereLight,
    PlaneGeometry: class extends Geometry { constructor() { super('plane'); } },
    BoxGeometry: class extends Geometry { constructor() { super('box'); } },
    RoundedBoxGeometry: class extends Geometry { constructor() { super('rounded-box'); } },
    SphereGeometry: class extends Geometry { constructor() { super('sphere'); } },
    MeshStandardMaterial: Material,
    Mesh,
    RoomEnvironment,
    PMREMGenerator,
    WebGLRenderer,
    Clock: class {},
    Timer: class {},
    SRGBColorSpace: 'srgb',
    ACESFilmicToneMapping: 4,
    PCFSoftShadowMap: 2,
  };

  return {
    mockThree,
    renderedSnapshots,
    setContextLost(v) {
      contextLost = v;
    },
    getRendererDisposeCount: () => rendererDisposeCount,
  };
}

test('1. Validator accepts setup3D/update3D and still accepts renderFrame only, rejecting partial/missing definitions', () => {
  const valid2D = `
function renderFrame(ctx, state, api) {
  ctx.fillStyle = '#09090b';
  ctx.fillRect(0, 0, state.width, state.height);
}
`;
  const res2D = validateGeneratedVideoCode(valid2D);
  assert.equal(res2D.ok, true);
  assert.equal(res2D.mode, '2d');
  assert.equal(detectVideoCodeMode(valid2D), '2d');
  assert.equal(isThreeVideoCode(valid2D), false);

  const valid3D = validateGeneratedVideoCode(THREE_TEST_VIDEO_CODE_SOURCE);
  assert.equal(valid3D.ok, true, `Expected valid 3D test code, got: ${valid3D.errors.join('; ')}`);
  assert.equal(valid3D.mode, '3d');
  assert.equal(detectVideoCodeMode(THREE_TEST_VIDEO_CODE_SOURCE), '3d');
  assert.equal(isThreeVideoCode(THREE_TEST_VIDEO_CODE_SOURCE), true);

  const missingUpdate3D = validateGeneratedVideoCode(`
function setup3D(scene, camera, THREE, api) {
  camera.position.set(0, 1, 4);
}
`);
  assert.equal(missingUpdate3D.ok, false);
  assert.ok(missingUpdate3D.errors.some((e) => e.includes('update3D')));

  const missingSetup3D = validateGeneratedVideoCode(`
function update3D(t, state, api) {
  api.three.camera.position.z = 4 + Math.sin(t);
}
`);
  assert.equal(missingSetup3D.ok, false);
  assert.ok(missingSetup3D.errors.some((e) => e.includes('setup3D')));

  const missingAll = validateGeneratedVideoCode(`
function helperOnly(x) { return x * 2; }
`);
  assert.equal(missingAll.ok, false);
  assert.ok(missingAll.errors.some((e) => e.includes('renderFrame') && e.includes('setup3D')));

  const unsafe3D = validateGeneratedVideoCode(`
function setup3D(scene, camera, THREE, api) {
  var g = window.document;
  camera.position.z = 3;
}
function update3D(t, state, api) {}
`);
  assert.equal(unsafe3D.ok, false);
  assert.ok(unsafe3D.errors.some((e) => /window|document/i.test(e)));

  const facadeSetupCode = `
var _box = null;
api.three.setup(function(scene, camera, THREE) {
  _box = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({}));
  scene.add(_box);
});
function update(t, state, api) {
  if (_box) _box.rotation.y = t;
}
`;
  const facadeRes = validateGeneratedVideoCode(facadeSetupCode);
  assert.equal(facadeRes.ok, true, `Expected facade setup+update to validate, got: ${facadeRes.errors.join('; ')}`);
  assert.equal(facadeRes.mode, '3d');
  assert.equal(isThreeVideoCode(facadeSetupCode), true);

  const missingUpdateAfterFacadeSetup = validateGeneratedVideoCode(`
api.three.setup(function(scene, camera, THREE) {
  camera.position.z = 4;
});
`);
  assert.equal(missingUpdateAfterFacadeSetup.ok, false);
  assert.ok(missingUpdateAfterFacadeSetup.errors.some((e) => /update/i.test(e)));

  const smoke3D = runHeadlessCodeSmokeTest({
    code: THREE_TEST_VIDEO_CODE_SOURCE,
    meta: createThreeTestVideoCode().meta,
  });
  assert.equal(smoke3D.ok, true, `Headless 3D smoke check failed: ${smoke3D.errors.join('; ')}`);

  const smokeFacade3D = runHeadlessCodeSmokeTest({
    code: facadeSetupCode,
    meta: createThreeTestVideoCode().meta,
  });
  assert.equal(smokeFacade3D.ok, true, `Headless facade 3D smoke check failed: ${smokeFacade3D.errors.join('; ')}`);
});

test('2. 3D sandbox determinism, facade isolation (no renderer, no raw window/document), and context-loss handling', async () => {
  const { mockThree, renderedSnapshots, setContextLost, getRendererDisposeCount } =
    createMockThreeSandboxEnv();

  const mockThreeBundleJs = `globalThis.__JEXRA_THREE__ = globalThis.__MOCK_THREE__;`;
  const html3D = buildSandboxIframeHtml({ threeBundleJs: mockThreeBundleJs });

  assert.match(html3D, /default-src 'none'/);
  assert.match(html3D, /connect-src 'none'/);
  assert.equal(/<script[^>]+src=/i.test(html3D), false, 'Must not use external script src');

  const scriptMatches = Array.from(html3D.matchAll(/<script>([\s\S]*?)<\/script>/gi));
  assert.equal(scriptMatches.length, 2, '3D sandbox HTML has Three bundle script + runtime script');

  const listeners = new Map();
  const portMessages = [];

  const mockDocument = {
    head: { appendChild: () => {} },
    createElement: (tag) => ({
      tagName: tag.toUpperCase(),
      width: 0,
      height: 0,
      addEventListener: () => {},
      getContext: (kind) => (kind.includes('webgl') ? { isContextLost: () => false } : {
        save() {}, restore() {}, setTransform() {}, fillRect() {},
      }),
    }),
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

  const ctx = vm.createContext({
    window: mockWindow,
    self: mockWindow,
    document: mockDocument,
    __MOCK_THREE__: mockThree,
    createImageBitmap: async (canvas) => ({
      width: canvas.width || 720,
      height: canvas.height || 1280,
      close() {},
    }),
    performance: { now: () => 10 },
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
  ctx.globalThis = ctx;

  for (const m of scriptMatches) {
    new vm.Script(m[1]).runInContext(ctx);
  }

  let nextMsgResolve = null;
  const waitForPortMsg = () =>
    new Promise((resolve) => {
      nextMsgResolve = resolve;
    });

  const mockPort = {
    onmessage: null,
    start() {},
    close() {},
    postMessage: (msg) => {
      portMessages.push(msg);
      if (nextMsgResolve) {
        const fn = nextMsgResolve;
        nextMsgResolve = null;
        fn(msg);
      }
    },
  };

  for (const fn of listeners.get('message') || []) {
    fn({ data: { type: 'jexra-bind-port' }, ports: [mockPort] });
  }
  assert.equal(portMessages[0]?.type, 'sandbox-ready');

  const probeCode = `
var _mesh = null;
function setup3D(scene, camera, THREE, api) {
  if (typeof window !== 'undefined' || typeof document !== 'undefined' || typeof WebGLRenderingContext !== 'undefined') {
    throw new Error('Forbidden globals leaked into setup3D');
  }
  if (api.three.renderer !== undefined || THREE.WebGLRenderer !== undefined || THREE.Clock !== undefined || THREE.Timer !== undefined) {
    throw new Error('Renderer and internal clocks must never be exposed via api.three');
  }
  var mutBlocked = false;
  try {
    THREE.InjectedTest = 123;
  } catch (_e) {
    mutBlocked = true;
  }
  if (!mutBlocked || 'InjectedTest' in THREE) {
    throw new Error('api.three.THREE must be frozen / read-only');
  }
  camera.position.set(0, 1, 5);
  var geo = new THREE.BoxGeometry(1, 1, 1);
  var mat = new THREE.MeshStandardMaterial({ color: 0xffffff });
  _mesh = new THREE.Mesh(geo, mat);
  scene.add(_mesh);
}
function update3D(t, state, api) {
  var jitter = Math.random();
  _mesh.position.y = Math.sin(t) + jitter * 0.25;
  _mesh.rotation.y = t * 1.5;
  api.three.camera.position.set(Math.sin(t) * 4, 1.5, Math.cos(t) * 4);
}
`;

  const testVideo = createThreeTestVideoCode();
  const initPromise = waitForPortMsg();
  mockPort.onmessage({
    data: {
      type: 'init',
      reqId: 1,
      code: probeCode,
      meta: testVideo.meta,
    },
  });
  const initRes = await initPromise;
  assert.equal(initRes?.type, 'init-ok', `Expected init-ok, got ${initRes?.type}: ${initRes?.message}`);

  const r1P = waitForPortMsg();
  mockPort.onmessage({
    data: { type: 'render', reqId: 2, frameIndex: 37, timeSec: 1.25, width: 720, height: 1280, duration: 4, fps: 30 },
  });
  assert.equal((await r1P)?.type, 'frame');

  const r2P = waitForPortMsg();
  mockPort.onmessage({
    data: { type: 'render', reqId: 3, frameIndex: 75, timeSec: 2.5, width: 720, height: 1280, duration: 4, fps: 30 },
  });
  assert.equal((await r2P)?.type, 'frame');

  const r3P = waitForPortMsg();
  mockPort.onmessage({
    data: { type: 'render', reqId: 4, frameIndex: 37, timeSec: 1.25, width: 720, height: 1280, duration: 4, fps: 30 },
  });
  assert.equal((await r3P)?.type, 'frame');

  assert.equal(renderedSnapshots.length, 3);
  assert.deepEqual(renderedSnapshots[0], renderedSnapshots[2], 'Same t twice must produce identical scene state');
  assert.notDeepEqual(renderedSnapshots[0], renderedSnapshots[1], 'Different t values must advance scene state');

  setContextLost(true);
  const errP = waitForPortMsg();
  mockPort.onmessage({
    data: { type: 'render', reqId: 5, frameIndex: 40, timeSec: 1.33, width: 720, height: 1280, duration: 4, fps: 30 },
  });
  const errMsg = await errP;
  assert.equal(errMsg?.type, 'error');
  assert.match(errMsg?.message || '', /3D is not supported on this device/i);

  mockPort.onmessage({ data: { type: 'dispose' } });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(getRendererDisposeCount(), 1);
});

test('3. Capability check returns unsupported cleanly without crashing when WebGL or DOM is unavailable and caches per session', async () => {
  clearThreeCapabilityCache();
  const nodeResult = await checkThreeCapability();
  assert.equal(nodeResult.supported, false);
  assert.ok(nodeResult.reason.length > 0);

  clearThreeCapabilityCache();
  let getContextCalls = 0;
  const fakeDoc = {
    createElement: () => ({
      width: 0,
      height: 0,
      getContext: () => {
        getContextCalls += 1;
        return null;
      },
    }),
  };

  const first = await checkThreeCapability({ documentRef: fakeDoc });
  assert.equal(first.supported, false);
  assert.match(first.reason, /3D is not supported/i);
  const callsAfterFirst = getContextCalls;
  assert.ok(callsAfterFirst >= 1);

  const second = await checkThreeCapability({ documentRef: fakeDoc });
  assert.equal(second.supported, false);
  assert.equal(second.reason, first.reason);
  assert.equal(getContextCalls, callsAfterFirst);
});

test('4. 2D regression: default buildSandboxIframeHtml pays zero Three.js cost while build-time bundle contains Three.js', () => {
  const html2D = buildSandboxIframeHtml();
  assert.equal(html2D.includes('MeshStandardMaterial'), false, '2D sandbox must not inline Three.js classes');
  assert.equal(html2D.includes(THREE_SANDBOX_BUNDLE_JS.slice(0, 120)), false, '2D sandbox must not inline Three.js bundle');
  assert.ok(html2D.length < 150_000, '2D sandbox HTML stays compact without Three.js payload');

  const scriptMatches2D = Array.from(html2D.matchAll(/<script>([\s\S]*?)<\/script>/gi));
  assert.equal(scriptMatches2D.length, 1, '2D sandbox HTML keeps exact single inline script');

  assert.ok(THREE_SANDBOX_BUNDLE_BYTES > 100_000, 'Build-time Three.js bundle must be populated');
  assert.equal(THREE_SANDBOX_BUNDLE_JS.includes('</script>'), false, 'Bundle must escape closing script tags');
});
