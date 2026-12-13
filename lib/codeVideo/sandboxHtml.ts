import { SANDBOX_THREE_TOOLKIT_SOURCE } from '@/lib/three/toolkitSource';
import { SANDBOX_RUNTIME_API_SOURCE } from './runtimeHelpers';

/**
 * Generates the self-contained HTML document loaded inside `<iframe sandbox="allow-scripts">`.
 *
 * Security model:
 * - NO `allow-same-origin` on iframe -> browser assigns opaque `null` origin
 *   (parent DOM, localStorage, sessionStorage, IndexedDB, cookies, API keys are unreachable).
 * - Strict CSP blocks `fetch`/`XHR`/`WebSocket`/`EventSource` (`connect-src 'none'`),
 *   disallows forms, objects, plugins, and base-uri overrides.
 * - Compiled user code executes inside a strict-mode closure that shadows all dangerous
 *   globals (`window`, `document`, `globalThis`, `self`, `top`, `parent`, `frames`, `fetch`,
 *   `localStorage`, `indexedDB`, `Function`, `eval`, etc.) as `undefined` and freezes deterministic
 *   `Math.random` / `Date.now` per frame.
 * - Accepts a dedicated `MessagePort` once during bootstrap so preview OR worker MP4 export
 *   can request deterministic `ImageBitmap` frames directly.
 */
export interface BuildSandboxHtmlOptions {
  threeBundleJs?: string;
}

export function buildSandboxIframeHtml(options?: BuildSandboxHtmlOptions): string {
  const threeEnabled = Boolean(
    options?.threeBundleJs && options.threeBundleJs.trim().length > 0
  );
  const threeScriptTag = threeEnabled
    ? `<script>\n${options!.threeBundleJs}\n</script>\n`
    : '';
  const threeToolkitBlock = threeEnabled
    ? `\n  ${SANDBOX_THREE_TOOLKIT_SOURCE}\n`
    : '';

  const csp = [
    "default-src 'none'",
    "script-src 'unsafe-inline' 'unsafe-eval'",
    "style-src 'unsafe-inline' https://fonts.googleapis.com",
    "font-src https://fonts.gstatic.com data:",
    "img-src blob: data:",
    "connect-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');

  return String.raw`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="${csp}" />
<title>JEXRA Sandbox</title>
<style>html,body{margin:0;padding:0;overflow:hidden;background:#09090b;}</style>
</head>
<body>
${threeScriptTag}<script>
(function() {
  'use strict';

  var sandboxReadyPosted = false;
  function postBootError(rawMsg) {
    if (sandboxReadyPosted) return;
    try {
      if (window.parent && window.parent !== window) {
        window.parent.postMessage(
          { type: 'jexra-sandbox-boot-error', message: String(rawMsg || 'Sandbox boot error') },
          '*'
        );
      }
    } catch (_e) {}
  }

  window.addEventListener('error', function(ev) {
    var msg = (ev && ev.message) || 'Script error in sandbox';
    if (ev && ev.lineno) {
      msg += ' (line ' + ev.lineno + ')';
    }
    postBootError(msg);
  });

  window.addEventListener('unhandledrejection', function(ev) {
    var reason = ev && ev.reason;
    var msg = reason && reason.message ? reason.message : String(reason || 'Unhandled rejection in sandbox');
    postBootError(msg);
  });

  ${SANDBOX_RUNTIME_API_SOURCE}
${threeToolkitBlock}
  var api = createVideoRuntimeApi();
  var compiledProgram = null;
  var videoMeta = {
    title: 'JEXRA Video',
    aspect: '9:16',
    width: 720,
    height: 1280,
    fps: 30,
    totalDuration: 30,
    language: 'en',
    screenTextPolicy: 'titles'
  };
  var imageAssets = {};
  var renderCanvas = null;
  var renderCtx = null;
  var webglCanvas = null;
  var threeRenderer = null;
  var webglContextLost = false;
  var activeThreeScene = null;
  var activeThreeCamera = null;
  var activeEnvRenderTarget = null;
  var activeThreeToolkit = null;
  var activeOverlayCtx = null;
  var activeOverlayState = null;
  var activeSetupCallbacks = [];
  var threeSetupExecuted = false;
  var lastThreeW = 0;
  var lastThreeH = 0;
  var frozenPublicThree = null;
  var activePort = null;
  var fontsReadyPromise = null;
  var fontLinkInjected = false;
  var currentTimeSec = 0;
  var currentFrameIdx = 0;

  var NativeMath = Math;
  var NativeDate = Date;

  function makeDeterministicMath() {
    var m = Object.create(NativeMath);
    var seedCounter = 0;
    Object.defineProperty(m, 'random', {
      value: function() {
        seedCounter += 1;
        return api.rand(currentFrameIdx * 10007 + seedCounter * 7919 + 13);
      },
      writable: false,
      configurable: false
    });
    return {
      mathObj: m,
      resetSeed: function() { seedCounter = 0; }
    };
  }

  var sandboxedMathWrap = makeDeterministicMath();

  function SandboxedDate() {
    if (arguments.length === 0) {
      return new NativeDate(NativeMath.round(currentTimeSec * 1000));
    }
    return new (Function.prototype.bind.apply(NativeDate, [null].concat(Array.prototype.slice.call(arguments))))();
  }
  SandboxedDate.now = function() {
    return NativeMath.round(currentTimeSec * 1000);
  };
  SandboxedDate.UTC = NativeDate.UTC;
  SandboxedDate.parse = NativeDate.parse;
  SandboxedDate.prototype = NativeDate.prototype;

  function ensureCanvas(width, height) {
    var w = NativeMath.max(2, NativeMath.round(width || 720));
    var h = NativeMath.max(2, NativeMath.round(height || 1280));
    if (!renderCanvas) {
      renderCanvas = document.createElement('canvas');
    }
    if (renderCanvas.width !== w || renderCanvas.height !== h) {
      renderCanvas.width = w;
      renderCanvas.height = h;
      renderCtx = renderCanvas.getContext('2d', { alpha: false });
    } else if (!renderCtx) {
      renderCtx = renderCanvas.getContext('2d', { alpha: false });
    }
    return { canvas: renderCanvas, ctx: renderCtx, w: w, h: h };
  }

  function injectNonBlockingFontsStylesheet() {
    if (fontLinkInjected || !document.head) return;
    fontLinkInjected = true;
    try {
      var link = document.createElement('link');
      link.rel = 'stylesheet';
      link.crossOrigin = 'anonymous';
      link.href = 'https://fonts.googleapis.com/css2?family=Atma:wght@400;500;600;700&family=Hind+Siliguri:wght@600;700&family=Inter:wght@400;600;700;800&family=Noto+Naskh+Arabic:wght@400;600;700&family=Noto+Sans+Bengali:wght@400;600;700;800&family=Noto+Sans+Devanagari:wght@400;600;700&display=swap';
      document.head.appendChild(link);
    } catch (_e) {}
  }

  function ensureFontsWarm() {
    if (fontsReadyPromise) return fontsReadyPromise;
    injectNonBlockingFontsStylesheet();
    if (!document.fonts || typeof document.fonts.load !== 'function') {
      fontsReadyPromise = Promise.resolve();
      return fontsReadyPromise;
    }
    var loads = [
      document.fonts.load("400 32px 'Inter'", 'Hello'),
      document.fonts.load("700 32px 'Inter'", 'Hello'),
      document.fonts.load("800 32px 'Inter'", 'Hello'),
      document.fonts.load("600 32px 'Atma'", 'বাংলা Hello'),
      document.fonts.load("700 32px 'Noto Sans Bengali'", 'বাংলা'),
      document.fonts.load("700 32px 'Hind Siliguri'", 'বাংলা'),
      document.fonts.load("700 32px 'Noto Sans Devanagari'", 'हिन्दी'),
      document.fonts.load("700 32px 'Noto Naskh Arabic'", 'العربية'),
      document.fonts.ready
    ];
    fontsReadyPromise = Promise.race([
      Promise.allSettled(loads),
      new Promise(function(res) { setTimeout(res, 1800); })
    ]);
    return fontsReadyPromise;
  }

  function getInternalThree() {
    if (typeof globalThis !== 'undefined' && globalThis.__JEXRA_THREE__) {
      return globalThis.__JEXRA_THREE__;
    }
    if (typeof window !== 'undefined' && window.__JEXRA_THREE__) {
      return window.__JEXRA_THREE__;
    }
    return null;
  }

  function getPublicThreeNamespace() {
    if (frozenPublicThree) return frozenPublicThree;
    var InternalThree = getInternalThree();
    if (!InternalThree) return null;
    var pub = {};
    var keys = Object.keys(InternalThree);
    for (var i = 0; i < keys.length; i++) {
      var key = keys[i];
      if (
        key === 'WebGLRenderer' ||
        key === 'WebGL1Renderer' ||
        key === 'Clock' ||
        key === 'Timer'
      ) {
        continue;
      }
      pub[key] = InternalThree[key];
    }
    frozenPublicThree = Object.freeze(pub);
    return frozenPublicThree;
  }

  function disposeThreeMaterial(mat) {
    if (!mat) return;
    if (Array.isArray(mat)) {
      for (var i = 0; i < mat.length; i++) {
        disposeThreeMaterial(mat[i]);
      }
      return;
    }
    var keys = Object.keys(mat);
    for (var k = 0; k < keys.length; k++) {
      var val = mat[keys[k]];
      if (val && typeof val === 'object' && val.isTexture && typeof val.dispose === 'function') {
        try { val.dispose(); } catch (_e) {}
      }
    }
    if (typeof mat.dispose === 'function') {
      try { mat.dispose(); } catch (_e) {}
    }
  }

  function disposeThreeSceneResources() {
    if (activeThreeToolkit && typeof activeThreeToolkit.dispose === 'function') {
      try { activeThreeToolkit.dispose(); } catch (_e) {}
    }
    activeThreeToolkit = null;
    activeOverlayCtx = null;
    activeOverlayState = null;
    if (activeEnvRenderTarget && typeof activeEnvRenderTarget.dispose === 'function') {
      try { activeEnvRenderTarget.dispose(); } catch (_e) {}
    }
    activeEnvRenderTarget = null;
    activeSetupCallbacks = [];
    threeSetupExecuted = false;

    if (!activeThreeScene) return;
    try {
      if (typeof activeThreeScene.traverse === 'function') {
        activeThreeScene.traverse(function(obj) {
          if (obj && obj.geometry && typeof obj.geometry.dispose === 'function') {
            try { obj.geometry.dispose(); } catch (_e) {}
          }
          if (obj && obj.material) {
            disposeThreeMaterial(obj.material);
          }
        });
      }
      if (activeThreeScene.background && activeThreeScene.background.isTexture && typeof activeThreeScene.background.dispose === 'function') {
        try { activeThreeScene.background.dispose(); } catch (_e) {}
      }
      if (activeThreeScene.environment && activeThreeScene.environment.isTexture && typeof activeThreeScene.environment.dispose === 'function') {
        try { activeThreeScene.environment.dispose(); } catch (_e) {}
      }
      if (typeof activeThreeScene.clear === 'function') {
        activeThreeScene.clear();
      }
    } catch (_e) {}
    activeThreeScene = null;
    activeThreeCamera = null;
    lastThreeW = 0;
    lastThreeH = 0;
  }

  function disposeThreeRenderer() {
    disposeThreeSceneResources();
    if (threeRenderer) {
      try {
        if (typeof threeRenderer.dispose === 'function') {
          threeRenderer.dispose();
        }
      } catch (_e) {}
      threeRenderer = null;
    }
    if (webglCanvas) {
      try {
        webglCanvas.width = 0;
        webglCanvas.height = 0;
      } catch (_e) {}
    }
    webglCanvas = null;
    webglContextLost = false;
  }

  function ensureThreeRenderer(width, height) {
    var InternalThree = getInternalThree();
    if (!InternalThree || typeof InternalThree.WebGLRenderer !== 'function') {
      throw new Error('3D is not supported on this device');
    }
    if (webglContextLost) {
      throw new Error('3D is not supported on this device');
    }

    var w = NativeMath.max(2, NativeMath.round(width || 720));
    var h = NativeMath.max(2, NativeMath.round(height || 1280));

    if (!webglCanvas) {
      webglCanvas = document.createElement('canvas');
      if (typeof webglCanvas.addEventListener === 'function') {
        webglCanvas.addEventListener('webglcontextlost', function(ev) {
          if (ev && typeof ev.preventDefault === 'function') ev.preventDefault();
          webglContextLost = true;
        }, false);
        webglCanvas.addEventListener('webglcontextrestored', function() {
          webglContextLost = false;
        }, false);
      }
    }

    if (!threeRenderer) {
      var probeCtx = null;
      try {
        probeCtx =
          webglCanvas.getContext('webgl2', { antialias: true, preserveDrawingBuffer: true, alpha: false }) ||
          webglCanvas.getContext('webgl', { antialias: true, preserveDrawingBuffer: true, alpha: false }) ||
          webglCanvas.getContext('experimental-webgl', { antialias: true, preserveDrawingBuffer: true, alpha: false });
      } catch (_e) {
        probeCtx = null;
      }
      if (!probeCtx) {
        throw new Error('3D is not supported on this device');
      }

      try {
        threeRenderer = new InternalThree.WebGLRenderer({
          canvas: webglCanvas,
          context: probeCtx,
          antialias: true,
          preserveDrawingBuffer: true,
          alpha: false,
          powerPreference: 'high-performance'
        });
      } catch (_e) {
        threeRenderer = null;
        throw new Error('3D is not supported on this device');
      }

      if (!threeRenderer || typeof threeRenderer.getContext !== 'function') {
        threeRenderer = null;
        throw new Error('3D is not supported on this device');
      }
      var gl = threeRenderer.getContext();
      if (!gl || (typeof gl.isContextLost === 'function' && gl.isContextLost())) {
        threeRenderer = null;
        throw new Error('3D is not supported on this device');
      }

      threeRenderer.setPixelRatio(1);
      if (InternalThree.SRGBColorSpace) {
        threeRenderer.outputColorSpace = InternalThree.SRGBColorSpace;
      }
      if (InternalThree.ACESFilmicToneMapping !== undefined) {
        threeRenderer.toneMapping = InternalThree.ACESFilmicToneMapping;
      }
      threeRenderer.toneMappingExposure = 1.0;
      if (threeRenderer.shadowMap) {
        threeRenderer.shadowMap.enabled = true;
        if (InternalThree.PCFSoftShadowMap !== undefined) {
          threeRenderer.shadowMap.type = InternalThree.PCFSoftShadowMap;
        }
      }
    }

    var activeGl = typeof threeRenderer.getContext === 'function' ? threeRenderer.getContext() : null;
    if (!activeGl || (typeof activeGl.isContextLost === 'function' && activeGl.isContextLost()) || webglContextLost) {
      throw new Error('3D is not supported on this device');
    }

    if (lastThreeW !== w || lastThreeH !== h || webglCanvas.width !== w || webglCanvas.height !== h) {
      threeRenderer.setSize(w, h, false);
      lastThreeW = w;
      lastThreeH = h;
    }

    if (activeThreeCamera && typeof activeThreeCamera.updateProjectionMatrix === 'function') {
      var aspect = w / h;
      if (activeThreeCamera.aspect !== aspect) {
        activeThreeCamera.aspect = aspect;
        activeThreeCamera.updateProjectionMatrix();
      }
    }

    return { renderer: threeRenderer, canvas: webglCanvas, w: w, h: h, InternalThree: InternalThree };
  }

  function attachThreeFacade(targetApi, width, height) {
    var surface = ensureThreeRenderer(width, height);
    var InternalThree = surface.InternalThree;
    var publicThree = getPublicThreeNamespace();
    if (!InternalThree || !publicThree) {
      throw new Error('3D is not supported on this device');
    }

    var scene = new InternalThree.Scene();
    var camera = new InternalThree.PerspectiveCamera(
      45,
      surface.w / surface.h,
      0.1,
      100
    );
    activeThreeScene = scene;
    activeThreeCamera = camera;
    activeSetupCallbacks = [];

    var registerSetupFn = function(fn) {
      if (!threeSetupExecuted && typeof fn === 'function') {
        activeSetupCallbacks.push(fn);
      }
    };
    var useRoomEnvFn = function(sigma) {
      if (!threeRenderer || !InternalThree.PMREMGenerator || !InternalThree.RoomEnvironment) {
        return null;
      }
      var pmrem = new InternalThree.PMREMGenerator(threeRenderer);
      var roomEnv = new InternalThree.RoomEnvironment();
      try {
        var blurSigma = typeof sigma === 'number' && Number.isFinite(sigma) ? sigma : 0.04;
        var envRT = pmrem.fromScene(roomEnv, blurSigma);
        if (activeEnvRenderTarget && typeof activeEnvRenderTarget.dispose === 'function') {
          try { activeEnvRenderTarget.dispose(); } catch (_e) {}
        }
        activeEnvRenderTarget = envRT;
        scene.environment = envRT.texture;
        return envRT.texture;
      } finally {
        if (typeof roomEnv.dispose === 'function') {
          roomEnv.dispose();
        }
        pmrem.dispose();
      }
    };

    var facade = null;
    if (typeof createThreeToolkit === 'function') {
      var toolkitInstance = createThreeToolkit(InternalThree, publicThree, targetApi, {
        scene: scene,
        camera: camera,
        registerSetup: registerSetupFn,
        useRoomEnvironment: useRoomEnvFn,
        getRendererInfo: function() {
          return threeRenderer && threeRenderer.info && threeRenderer.info.render
            ? threeRenderer.info.render
            : null;
        },
        getActiveOverlay: function() {
          return activeOverlayCtx
            ? { ctx: activeOverlayCtx, state: activeOverlayState }
            : null;
        }
      });
      activeThreeToolkit = toolkitInstance;
      facade = toolkitInstance.facade;
    } else {
      facade = Object.freeze({
        THREE: publicThree,
        scene: scene,
        camera: camera,
        setup: registerSetupFn,
        useRoomEnvironment: useRoomEnvFn
      });
    }

    Object.defineProperty(targetApi, 'three', {
      value: facade,
      writable: false,
      enumerable: true,
      configurable: false
    });

    return { facade: facade, scene: scene, camera: camera, publicThree: publicThree };
  }

  function compileUserCode(code) {
    var outerFactory = new Function(
      '__api',
      '__hasSetupCallbacks',
      '__math',
      '__date',
      'window', 'document', 'globalThis', 'self', 'top', 'parent', 'frames', 'opener',
      'fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'navigator', 'location',
      'history', 'localStorage', 'sessionStorage', 'indexedDB', 'caches', 'cookieStore',
      'importScripts', 'Function', 'eval', 'setTimeout', 'setInterval', 'setImmediate',
      'requestAnimationFrame', 'cancelAnimationFrame', 'queueMicrotask',
      'postMessage', 'MessageChannel', 'MessagePort', 'Worker', 'SharedWorker', 'ServiceWorker', 'BroadcastChannel',
      'Reflect', 'Proxy', 'WeakRef', 'FinalizationRegistry',
      'alert', 'confirm', 'prompt', 'open', 'close', 'print', 'crypto', 'Atomics', 'SharedArrayBuffer', 'WebAssembly',
      'WebGLRenderingContext', 'WebGL2RenderingContext', 'HTMLCanvasElement', 'OffscreenCanvas',
      'Math', 'Date',
      'return (function() {\n' +
      '  "use strict";\n' +
      '  var api = __api;\n' +
      code +
      '\n  var hasSetup3D = (typeof setup3D === "function");\n' +
      '  var hasUpdate3D = (typeof update3D === "function");\n' +
      '  var hasAltUpdate = (typeof update === "function");\n' +
      '  var hasOverlay = (typeof overlay === "function");\n' +
      '  var hasFacadeSetup = Boolean(__api && __api.three && __hasSetupCallbacks());\n' +
      '  if (hasSetup3D && hasUpdate3D) {\n' +
      '    return { mode: "3d", setup3D: setup3D, update3D: update3D, overlay: hasOverlay ? overlay : null };\n' +
      '  }\n' +
      '  if (hasFacadeSetup && (hasAltUpdate || hasUpdate3D)) {\n' +
      '    return { mode: "3d", setup3D: hasSetup3D ? setup3D : null, update3D: hasUpdate3D ? update3D : update, overlay: hasOverlay ? overlay : null };\n' +
      '  }\n' +
      '  if (hasSetup3D || hasUpdate3D || hasFacadeSetup) {\n' +
      '    throw new Error("Generated 3D code must define setup3D/update3D or api.three.setup with update(t, state, api)");\n' +
      '  }\n' +
      '  if (typeof renderFrame !== "function") {\n' +
      '    throw new Error("Generated code did not define renderFrame(ctx, state, api) or setup3D/update3D");\n' +
      '  }\n' +
      '  return { mode: "2d", renderFrame: renderFrame };\n' +
      '})();'
    );

    var compiled = outerFactory(
      api,
      function() { return activeSetupCallbacks.length > 0; },
      sandboxedMathWrap.mathObj,
      SandboxedDate,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined,
      sandboxedMathWrap.mathObj,
      SandboxedDate
    );

    if (!compiled || (compiled.mode !== '2d' && compiled.mode !== '3d')) {
      throw new Error('Compiled module did not return a valid renderer entrypoint.');
    }
    return compiled;
  }

  function disposeImages() {
    for (var k in imageAssets) {
      if (Object.prototype.hasOwnProperty.call(imageAssets, k)) {
        try {
          if (imageAssets[k] && typeof imageAssets[k].close === 'function') {
            imageAssets[k].close();
          }
        } catch (_e) {}
      }
    }
    imageAssets = {};
  }

  async function handlePortMessage(port, msg) {
    if (!msg || typeof msg.type !== 'string') return;
    var reqId = msg.reqId;

    if (msg.type === 'init') {
      try {
        compiledProgram = null;
        disposeThreeSceneResources();
        disposeImages();
        if (msg.meta && typeof msg.meta === 'object') {
          videoMeta = Object.assign(
            {
              title: 'JEXRA Video',
              aspect: '9:16',
              width: 720,
              height: 1280,
              fps: 30,
              totalDuration: 30,
              language: 'en',
              timeline: null
            },
            msg.meta
          );
        }
        api = createVideoRuntimeApi(
          videoMeta && videoMeta.timeline ? videoMeta.timeline : null,
          {
            screenTextPolicy:
              videoMeta && videoMeta.screenTextPolicy === 'none' ? 'none' : 'titles'
          }
        );
        if (Array.isArray(msg.imageEntries)) {
          for (var i = 0; i < msg.imageEntries.length; i++) {
            var item = msg.imageEntries[i];
            if (item && item.id && item.bitmap) {
              imageAssets[item.id] = item.bitmap;
              if (i === 0 && !imageAssets.uploaded) {
                imageAssets.uploaded = item.bitmap;
              }
            }
          }
        }
        await ensureFontsWarm();

        var rawCode = String(msg.code || '');
        var looksLike3D =
          /\b(?:function\s+setup3D|(?:const|let|var)\s+setup3D\s*=)\b/.test(rawCode) ||
          /\b(?:function\s+update3D|(?:const|let|var)\s+update3D\s*=)\b/.test(rawCode) ||
          /\bapi\s*\.\s*three\s*\.\s*setup\b/.test(rawCode);
        var threeCtx = null;
        if (looksLike3D) {
          threeCtx = attachThreeFacade(
            api,
            videoMeta.width || 720,
            videoMeta.height || 1280
          );
        }

        compiledProgram = compileUserCode(rawCode);
        if (compiledProgram.mode === '3d') {
          if (!threeCtx) {
            threeCtx = attachThreeFacade(
              api,
              videoMeta.width || 720,
              videoMeta.height || 1280
            );
          }
          currentTimeSec = 0;
          currentFrameIdx = 0;
          sandboxedMathWrap.resetSeed();
          if (typeof compiledProgram.setup3D === 'function') {
            compiledProgram.setup3D(
              threeCtx.scene,
              threeCtx.camera,
              threeCtx.publicThree,
              api
            );
          }
          for (var cbIdx = 0; cbIdx < activeSetupCallbacks.length; cbIdx++) {
            activeSetupCallbacks[cbIdx](
              threeCtx.scene,
              threeCtx.camera,
              threeCtx.publicThree,
              api
            );
          }
          threeSetupExecuted = true;
        }
        port.postMessage({ type: 'init-ok', reqId: reqId, mode: compiledProgram.mode });
      } catch (err) {
        disposeThreeSceneResources();
        compiledProgram = null;
        port.postMessage({
          type: 'error',
          reqId: reqId,
          phase: 'compile',
          message: err && err.message ? err.message : String(err)
        });
      }
      return;
    }

    if (msg.type === 'render') {
      try {
        if (!compiledProgram) {
          throw new Error('Sandbox renderer is not initialized.');
        }
        var frameStartMs = (typeof performance !== 'undefined' && typeof performance.now === 'function')
          ? performance.now()
          : 0;
        var targetW = msg.width || videoMeta.width || 720;
        var targetH = msg.height || videoMeta.height || 1280;
        var duration = NativeMath.max(0.5, Number(msg.duration || videoMeta.totalDuration || 30));
        var fps = Number(msg.fps || videoMeta.fps || 30) || 30;
        var t = api.clamp(Number(msg.timeSec || 0), 0, duration);
        currentTimeSec = t;
        currentFrameIdx = NativeMath.max(0, NativeMath.floor(t * fps));
        sandboxedMathWrap.resetSeed();

        var state = {
          t: t,
          duration: duration,
          progress: api.clamp(t / duration, 0, 1),
          width: NativeMath.max(2, NativeMath.round(targetW)),
          height: NativeMath.max(2, NativeMath.round(targetH)),
          fps: fps,
          frame: currentFrameIdx,
          aspect: videoMeta.aspect || '9:16',
          language: videoMeta.language || 'en',
          title: videoMeta.title || 'JEXRA Video',
          images: Object.freeze(Object.assign({}, imageAssets))
        };

        var bitmap = null;
        if (compiledProgram.mode === '3d') {
          if (!activeThreeScene || !activeThreeCamera) {
            throw new Error('3D scene is not initialized.');
          }
          var surface3D = ensureThreeRenderer(targetW, targetH);
          compiledProgram.update3D(t, state, api);
          surface3D.renderer.render(activeThreeScene, activeThreeCamera);
          var glAfter = typeof surface3D.renderer.getContext === 'function'
            ? surface3D.renderer.getContext()
            : null;
          if (!glAfter || (typeof glAfter.isContextLost === 'function' && glAfter.isContextLost()) || webglContextLost) {
            throw new Error('3D is not supported on this device');
          }
          if (typeof compiledProgram.overlay === 'function') {
            var overlaySurface = ensureCanvas(surface3D.w, surface3D.h);
            var overlayCtx = overlaySurface.ctx;
            if (!overlayCtx) {
              throw new Error('Could not create 2D overlay canvas context in sandbox.');
            }
            overlayCtx.save();
            overlayCtx.setTransform(1, 0, 0, 1, 0, 0);
            overlayCtx.globalAlpha = 1;
            overlayCtx.globalCompositeOperation = 'source-over';
            overlayCtx.clearRect(0, 0, overlaySurface.w, overlaySurface.h);
            overlayCtx.drawImage(surface3D.canvas, 0, 0, overlaySurface.w, overlaySurface.h);
            activeOverlayCtx = overlayCtx;
            activeOverlayState = state;
            try {
              compiledProgram.overlay(overlayCtx, state, api);
            } finally {
              activeOverlayCtx = null;
              activeOverlayState = null;
              overlayCtx.restore();
            }
            bitmap = await createImageBitmap(overlaySurface.canvas);
          } else {
            bitmap = await createImageBitmap(surface3D.canvas);
          }
        } else {
          var surface = ensureCanvas(targetW, targetH);
          var ctx = surface.ctx;
          if (!ctx) {
            throw new Error('Could not create 2D canvas context in sandbox.');
          }

          ctx.save();
          ctx.setTransform(1, 0, 0, 1, 0, 0);
          ctx.globalAlpha = 1;
          ctx.globalCompositeOperation = 'source-over';
          ctx.fillStyle = '#09090b';
          ctx.fillRect(0, 0, surface.w, surface.h);

          compiledProgram.renderFrame(ctx, state, api);
          ctx.restore();

          bitmap = await createImageBitmap(surface.canvas);
        }

        var frameEndMs = (typeof performance !== 'undefined' && typeof performance.now === 'function')
          ? performance.now()
          : 0;
        var renderMs = frameEndMs >= frameStartMs ? Number((frameEndMs - frameStartMs).toFixed(2)) : undefined;

        port.postMessage(
          { type: 'frame', reqId: reqId, frameIndex: msg.frameIndex, bitmap: bitmap, renderMs: renderMs },
          [bitmap]
        );
      } catch (err) {
        port.postMessage({
          type: 'error',
          reqId: reqId,
          phase: 'render',
          frameIndex: msg.frameIndex,
          message: err && err.message ? err.message : String(err)
        });
      }
      return;
    }

    if (msg.type === 'dispose') {
      compiledProgram = null;
      disposeThreeRenderer();
      disposeImages();
      try { port.close(); } catch (_e) {}
    }
  }

  function bindPort(port) {
    if (activePort && activePort !== port) {
      try { activePort.close(); } catch (_e) {}
    }
    activePort = port;
    port.onmessage = function(ev) {
      void handlePortMessage(port, ev.data);
    };
    if (typeof port.start === 'function') {
      port.start();
    }
    try {
      port.postMessage({ type: 'sandbox-ready' });
      sandboxReadyPosted = true;
      setTimeout(injectNonBlockingFontsStylesheet, 0);
    } catch (_e) {}
  }

  window.addEventListener('message', function(ev) {
    if (!ev.data || ev.data.type !== 'jexra-bind-port') return;
    var port = ev.ports && ev.ports[0];
    if (!port) return;
    bindPort(port);
  });
})();
</script>
</body>
</html>`;
}
