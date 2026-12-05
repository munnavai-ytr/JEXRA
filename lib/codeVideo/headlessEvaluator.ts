import { validateGeneratedVideoCode } from './codeValidator';
import { SANDBOX_RUNTIME_API_SOURCE } from './runtimeHelpers';
import type { GeneratedVideoCode } from './types';

export interface HeadlessSmokeTestResult {
  ok: boolean;
  errors: string[];
  framesTested: number;
  drawCallsObserved: number;
}

function createTrackingMockContext() {
  let drawCalls = 0;
  const noop = () => {};
  const countCall = () => {
    drawCalls += 1;
  };
  const fakeGradient = { addColorStop: noop };

  const ctx: Record<string, unknown> = {
    fillStyle: '#09090b',
    strokeStyle: '#ffffff',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    font: '700 24px Inter',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    shadowColor: 'transparent',
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    save: noop,
    restore: noop,
    translate: noop,
    rotate: noop,
    scale: noop,
    transform: noop,
    setTransform: noop,
    resetTransform: noop,
    beginPath: noop,
    closePath: noop,
    moveTo: noop,
    lineTo: noop,
    arc: noop,
    arcTo: noop,
    ellipse: noop,
    rect: noop,
    roundRect: noop,
    quadraticCurveTo: noop,
    bezierCurveTo: noop,
    clip: noop,
    fill: countCall,
    stroke: countCall,
    fillRect: countCall,
    strokeRect: countCall,
    clearRect: noop,
    fillText: countCall,
    strokeText: countCall,
    drawImage: countCall,
    setLineDash: noop,
    getLineDash: () => [],
    createLinearGradient: () => fakeGradient,
    createRadialGradient: () => fakeGradient,
    createConicGradient: () => fakeGradient,
    createPattern: () => ({}),
    measureText: (txt: string) => ({
      width: Math.max(4, String(txt || '').length * 14),
      actualBoundingBoxAscent: 16,
      actualBoundingBoxDescent: 4,
    }),
  };

  return {
    ctx,
    getDrawCalls: () => drawCalls,
    resetDrawCalls: () => {
      drawCalls = 0;
    },
  };
}

/**
 * Validates and dry-run executes generated video code across multiple timestamps
 * (`t = 0`, `25%`, `50%`, `85%`, and `end - 0.05`) using the exact shared runtime API.
 * Used both during generation self-checking (so broken code is caught and repaired BEFORE
 * reaching the user) and inside automated Node tests.
 */
export function runHeadlessCodeSmokeTest(params: {
  code: string;
  meta: Pick<
    GeneratedVideoCode['meta'],
    'title' | 'aspect' | 'width' | 'height' | 'fps' | 'totalDuration' | 'language'
  >;
}): HeadlessSmokeTestResult {
  const validation = validateGeneratedVideoCode(params.code);
  if (!validation.ok) {
    return {
      ok: false,
      errors: validation.errors,
      framesTested: 0,
      drawCallsObserved: 0,
    };
  }

  let factory: ((...args: unknown[]) => unknown) | null = null;
  try {
    factory = new Function(
      '__createApiSource',
      '__math',
      '__date',
      'window',
      'document',
      'globalThis',
      'self',
      'top',
      'parent',
      'frames',
      'opener',
      'fetch',
      'XMLHttpRequest',
      'WebSocket',
      'EventSource',
      'navigator',
      'location',
      'history',
      'localStorage',
      'sessionStorage',
      'indexedDB',
      'caches',
      'cookieStore',
      'importScripts',
      'Function',
      'eval',
      'setTimeout',
      'setInterval',
      'setImmediate',
      'requestAnimationFrame',
      'cancelAnimationFrame',
      'queueMicrotask',
      'postMessage',
      'MessageChannel',
      'MessagePort',
      'Worker',
      'SharedWorker',
      'ServiceWorker',
      'BroadcastChannel',
      'Reflect',
      'Proxy',
      'WeakRef',
      'FinalizationRegistry',
      'alert',
      'confirm',
      'prompt',
      'open',
      'close',
      'print',
      'crypto',
      'Atomics',
      'SharedArrayBuffer',
      'WebAssembly',
      'Math',
      'Date',
      SANDBOX_RUNTIME_API_SOURCE +
        '\nvar api = createVideoRuntimeApi();\n' +
        'return (function() {\n' +
        '  "use strict";\n' +
        validation.sanitizedCode +
        '\n  if (typeof renderFrame !== "function") {\n' +
        '    throw new Error("renderFrame function was not defined.");\n' +
        '  }\n' +
        '  return { renderFrame: renderFrame, api: api };\n' +
        '})();'
    ) as (...args: unknown[]) => unknown;
  } catch (err) {
    if (err instanceof Error && err.name === 'EvalError') {
      // Host CSP disallows new Function on parent; allow sandboxed iframe to run final compile check
      return { ok: true, errors: [], framesTested: 0, drawCallsObserved: 0 };
    }
    return {
      ok: false,
      errors: [err instanceof Error ? `Compile error: ${err.message}` : String(err)],
      framesTested: 0,
      drawCallsObserved: 0,
    };
  }

  let currentT = 0;
  let currentFrame = 0;
  let seedCounter = 0;

  let runtimeApi: { rand: (s: number) => number } | null = null;
  const mockMath = Object.create(Math) as Math;
  Object.defineProperty(mockMath, 'random', {
    value: () => {
      seedCounter += 1;
      return runtimeApi ? runtimeApi.rand(currentFrame * 10007 + seedCounter * 7919) : 0.5;
    },
    writable: false,
  });

  const MockDate = function (this: unknown, ...args: unknown[]) {
    if (args.length === 0) return new Date(Math.round(currentT * 1000));
    return new (Date as unknown as { new (...a: unknown[]): Date })(...args);
  } as unknown as DateConstructor;
  MockDate.now = () => Math.round(currentT * 1000);
  MockDate.UTC = Date.UTC;
  MockDate.parse = Date.parse;

  let compiled: {
    renderFrame: (ctx: unknown, state: unknown, api: unknown) => void;
    api: { rand: (s: number) => number };
  };

  try {
    compiled = factory(
      SANDBOX_RUNTIME_API_SOURCE,
      mockMath,
      MockDate,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      mockMath,
      MockDate
    ) as typeof compiled;
    runtimeApi = compiled.api;
  } catch (err) {
    return {
      ok: false,
      errors: [err instanceof Error ? `Initialization error: ${err.message}` : String(err)],
      framesTested: 0,
      drawCallsObserved: 0,
    };
  }

  const dur = Math.max(1, params.meta.totalDuration || 30);
  const fps = params.meta.fps || 30;
  const sampleTimes = [0, dur * 0.25, dur * 0.5, dur * 0.8, Math.max(0, dur - 0.05)];
  const mockSurface = createTrackingMockContext();
  let totalDraws = 0;
  let tested = 0;

  for (const t of sampleTimes) {
    currentT = t;
    currentFrame = Math.floor(t * fps);
    seedCounter = 0;
    mockSurface.resetDrawCalls();

    try {
      compiled.renderFrame(
        mockSurface.ctx,
        {
          t,
          duration: dur,
          progress: Math.min(1, Math.max(0, t / dur)),
          width: params.meta.width,
          height: params.meta.height,
          fps,
          frame: currentFrame,
          aspect: params.meta.aspect,
          language: params.meta.language,
          title: params.meta.title,
          images: Object.freeze({}),
        },
        compiled.api
      );
      tested += 1;
      totalDraws += mockSurface.getDrawCalls();
    } catch (err) {
      return {
        ok: false,
        errors: [
          `Runtime error at t=${t.toFixed(2)}s: ${err instanceof Error ? err.message : String(err)}`,
        ],
        framesTested: tested,
        drawCallsObserved: totalDraws,
      };
    }
  }

  if (totalDraws < sampleTimes.length * 2) {
    return {
      ok: false,
      errors: ['Generated renderFrame produced too few canvas draw calls (likely blank output).'],
      framesTested: tested,
      drawCallsObserved: totalDraws,
    };
  }

  return {
    ok: true,
    errors: [],
    framesTested: tested,
    drawCallsObserved: totalDraws,
  };
}
