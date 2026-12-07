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
export function buildSandboxIframeHtml(): string {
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
<script>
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

  var api = createVideoRuntimeApi();
  var compiledRender = null;
  var videoMeta = {
    title: 'JEXRA Video',
    aspect: '9:16',
    width: 720,
    height: 1280,
    fps: 30,
    totalDuration: 30,
    language: 'en'
  };
  var imageAssets = {};
  var renderCanvas = null;
  var renderCtx = null;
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

  function compileUserCode(code) {
    var outerFactory = new Function(
      '__api',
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
      'Math', 'Date',
      'return (function() {\n' +
      '  "use strict";\n' +
      '  var api = __api;\n' +
      code +
      '\n  if (typeof renderFrame !== "function") {\n' +
      '    throw new Error("Generated code did not define renderFrame(ctx, state, api)");\n' +
      '  }\n' +
      '  return renderFrame;\n' +
      '})();'
    );

    var fn = outerFactory(
      api,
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
      sandboxedMathWrap.mathObj,
      SandboxedDate
    );

    if (typeof fn !== 'function') {
      throw new Error('Compiled module did not return a renderFrame function.');
    }
    return fn;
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
        compiledRender = null;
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
              language: 'en'
            },
            msg.meta
          );
        }
        if (api && api.art) {
          if (Array.isArray(videoMeta.palette)) {
            api.art.setDefaultPalette(videoMeta.palette);
          }
          api.art.setLowEnd(Boolean(videoMeta.lowEndMode));
          api.art.registerCustomSpecs(videoMeta.customArtSpecs || {});
        }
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
        compiledRender = compileUserCode(String(msg.code || ''));
        port.postMessage({ type: 'init-ok', reqId: reqId });
      } catch (err) {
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
        if (!compiledRender) {
          throw new Error('Sandbox renderer is not initialized.');
        }
        var targetW = msg.width || videoMeta.width || 720;
        var targetH = msg.height || videoMeta.height || 1280;
        var surface = ensureCanvas(targetW, targetH);
        var ctx = surface.ctx;
        if (!ctx) {
          throw new Error('Could not create 2D canvas context in sandbox.');
        }

        var duration = NativeMath.max(0.5, Number(msg.duration || videoMeta.totalDuration || 30));
        var fps = Number(msg.fps || videoMeta.fps || 30) || 30;
        var t = api.clamp(Number(msg.timeSec || 0), 0, duration);
        currentTimeSec = t;
        currentFrameIdx = NativeMath.max(0, NativeMath.floor(t * fps));
        sandboxedMathWrap.resetSeed();

        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.globalAlpha = 1;
        ctx.globalCompositeOperation = 'source-over';
        ctx.fillStyle = '#09090b';
        ctx.fillRect(0, 0, surface.w, surface.h);

        var state = {
          t: t,
          duration: duration,
          progress: api.clamp(t / duration, 0, 1),
          width: surface.w,
          height: surface.h,
          fps: fps,
          frame: currentFrameIdx,
          aspect: videoMeta.aspect || '9:16',
          language: videoMeta.language || 'en',
          title: videoMeta.title || 'JEXRA Video',
          images: Object.freeze(Object.assign({}, imageAssets))
        };

        compiledRender(ctx, state, api);
        ctx.restore();

        var bitmap = await createImageBitmap(surface.canvas);
        port.postMessage(
          { type: 'frame', reqId: reqId, frameIndex: msg.frameIndex, bitmap: bitmap },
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
      compiledRender = null;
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
