import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyProbe,
  ExportError,
  finalizeCompositeFrame,
  planExport,
  runExportFrameLoop,
  selectCopyStrategy,
} from '../lib/export/index.ts';
import { drawCaptions } from '../lib/render3d/index.ts';

function makeBlankProbe() {
  return classifyProbe([0, 0, 0, 255, 1, 2, 1, 255]);
}

function makeRichProbe() {
  return classifyProbe([
    20, 30, 60, 255,
    120, 180, 220, 255,
    240, 210, 160, 255,
  ]);
}

function makeFakeCompositeCtx(sceneRgba) {
  const pixels = new Uint8ClampedArray(sceneRgba);
  return {
    pixels,
    drewText: [],
    font: '',
    direction: 'inherit',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    lineJoin: 'miter',
    miterLimit: 10,
    lineWidth: 1,
    strokeStyle: '#000',
    fillStyle: '#fff',
    clearRect() {
      pixels.fill(0);
    },
    save() {},
    measureText(text) {
      return { width: text.length * 16 };
    },
    translate() {},
    scale() {},
    strokeText() {},
    fillText(text) {
      this.drewText.push(text);
    },
    restore() {},
  };
}

test('selectCopyStrategy commits immediately on S1 when non-blank without calling fallbacks or S4 reference', async () => {
  const tried = [];
  let s4Calls = 0;
  let activeCount = 0;

  const res = await selectCopyStrategy({
    createAndProbe: async (strategy) => {
      tried.push(strategy);
      activeCount += 1;
      return {
        handle: { id: strategy },
        firstProbe: makeRichProbe(),
        midProbe: makeRichProbe(),
      };
    },
    disposeHandle: () => {
      activeCount -= 1;
    },
    probeS4Reference: async () => {
      s4Calls += 1;
      return { firstProbe: makeRichProbe(), midProbe: makeRichProbe() };
    },
  });

  assert.equal(res.strategy, 'S1');
  assert.deepEqual(tried, ['S1']);
  assert.equal(s4Calls, 0);
  assert.equal(activeCount, 1);
  assert.deepEqual(res.fallbacks, []);
});

test('selectCopyStrategy falls back S1->S2->S3 cleanly, disposes prior handles, and calls S4 ref at most once', async () => {
  const events = [];
  let activeHandles = 0;
  let maxActiveHandles = 0;
  let s4RefCalls = 0;

  const res = await selectCopyStrategy({
    createAndProbe: async (strategy) => {
      events.push(`create:${strategy}`);
      activeHandles += 1;
      if (activeHandles > maxActiveHandles) maxActiveHandles = activeHandles;
      const ok = strategy === 'S3';
      return {
        handle: { strategy },
        firstProbe: ok ? makeRichProbe() : makeBlankProbe(),
        midProbe: ok ? makeRichProbe() : makeBlankProbe(),
      };
    },
    disposeHandle: (h) => {
      events.push(`dispose:${h.strategy}`);
      activeHandles -= 1;
    },
    probeS4Reference: async () => {
      s4RefCalls += 1;
      return { firstProbe: makeRichProbe(), midProbe: makeRichProbe() };
    },
  });

  assert.equal(res.strategy, 'S3');
  assert.equal(s4RefCalls, 1);
  assert.equal(maxActiveHandles, 1, 'disposes rejected candidate before opening the next');
  assert.equal(activeHandles, 1);
  assert.deepEqual(events, [
    'create:S1',
    'dispose:S1',
    'create:S2',
    'dispose:S2',
    'create:S3',
  ]);
  assert.equal(res.fallbacks.length, 2);
});

test('selectCopyStrategy reuses cached strategy and invalidates + falls through once if cached breaks', async () => {
  const triedOk = [];
  const resOk = await selectCopyStrategy({
    cachedStrategy: 'S3',
    createAndProbe: async (strategy) => {
      triedOk.push(strategy);
      return {
        handle: { strategy },
        firstProbe: makeRichProbe(),
        midProbe: makeRichProbe(),
      };
    },
    disposeHandle: () => {},
  });
  assert.equal(resOk.strategy, 'S3');
  assert.equal(resOk.usedCached, true);
  assert.deepEqual(triedOk, ['S3']);

  const triedFallback = [];
  let invalidated = 0;
  const resFallback = await selectCopyStrategy({
    cachedStrategy: 'S3',
    onInvalidateCache: () => {
      invalidated += 1;
    },
    createAndProbe: async (strategy) => {
      triedFallback.push(strategy);
      const ok = strategy === 'S4';
      return {
        handle: { strategy },
        firstProbe: ok ? makeRichProbe() : makeBlankProbe(),
        midProbe: ok ? makeRichProbe() : makeBlankProbe(),
      };
    },
    disposeHandle: () => {},
    probeS4Reference: async () => ({ firstProbe: makeRichProbe(), midProbe: makeRichProbe() }),
  });

  assert.equal(invalidated, 1);
  assert.equal(resFallback.strategy, 'S4');
  assert.equal(resFallback.usedCached, false);
  assert.deepEqual(triedFallback, ['S3', 'S1', 'S2', 'S4']);
});

test('selectCopyStrategy throws render_blank when all strategies return blank and disposes everything', async () => {
  let active = 0;
  await assert.rejects(
    () =>
      selectCopyStrategy({
        expectedBgNonBlank: true,
        createAndProbe: async (strategy) => {
          active += 1;
          return {
            handle: { strategy },
            firstProbe: makeBlankProbe(),
            midProbe: makeBlankProbe(),
          };
        },
        disposeHandle: () => {
          active -= 1;
        },
        probeS4Reference: async () => ({
          firstProbe: makeBlankProbe(),
          midProbe: makeBlankProbe(),
        }),
      }),
    (err) => err instanceof ExportError && err.kind === 'render_blank'
  );
  assert.equal(active, 0);
});

test('selectCopyStrategy propagates cancellation without masking it as render_blank', async () => {
  await assert.rejects(
    () =>
      selectCopyStrategy({
        createAndProbe: async () => {
          throw new ExportError('cancelled');
        },
        disposeHandle: () => {},
      }),
    (err) => err instanceof ExportError && err.kind === 'cancelled'
  );
});

test('runExportFrameLoop awaits async renderFrame (for createImageBitmap) and closes every frame', async () => {
  const plan = planExport({ durationSec: 1, fps: 24, quality: 'medium' });
  let closed = 0;
  let encoded = 0;

  const encoder = {
    encodeQueueSize: 0,
    encode() {
      encoded += 1;
    },
    async flush() {},
    close() {},
  };

  const res = await runExportFrameLoop({
    plan,
    encoder,
    yieldTick: async () => {},
    renderFrame: async () => ({
      close() {
        closed += 1;
      },
    }),
  });

  assert.equal(res.framesEncoded, plan.frames);
  assert.equal(encoded, plan.frames);
  assert.equal(closed, plan.frames);
});

test('finalizeCompositeFrame post-caption sentinel catches clear:true wipe as render_blank and passes with clear:false', async () => {
  const sceneRgba = [
    20, 30, 60, 255,
    120, 180, 220, 255,
    240, 210, 160, 255,
  ];
  const captionWords = [{ text: 'Hello world', progress: 0.5, wordIndex: 0 }];
  const plan = planExport({ durationSec: 1, fps: 24, quality: 'medium' });

  // 1. Old bug: captions clear the composite canvas after scene copy -> post-caption sentinel catches blank -> render_blank
  const buggyCtx = makeFakeCompositeCtx(sceneRgba);
  const buggyEncoder = { encodeQueueSize: 0, encode() {}, async flush() {}, close() {} };
  await assert.rejects(
    () =>
      runExportFrameLoop({
        plan,
        encoder: buggyEncoder,
        yieldTick: async () => {},
        renderFrame: async (idx) => {
          buggyCtx.pixels.set(sceneRgba);
          const { sentinelBlank } = finalizeCompositeFrame({
            ctx: buggyCtx,
            drawCaptionsFn: (ctx) =>
              drawCaptions(ctx, captionWords, { width: 720, height: 1280 }),
            sampleSentinel: idx === 0,
            readSentinelProbe: (ctx) => classifyProbe(ctx.pixels),
          });
          if (idx === 0 && sentinelBlank) {
            throw new ExportError('render_blank', 'First frame wiped by caption clearRect');
          }
          return { close() {} };
        },
      }),
    (err) => err instanceof ExportError && err.kind === 'render_blank'
  );

  // 2. Fixed behavior: captions pass clear:false -> scene pixels stay intact -> sentinelBlank is false -> completes
  const fixedCtx = makeFakeCompositeCtx(sceneRgba);
  let encoded = 0;
  const fixedEncoder = {
    encodeQueueSize: 0,
    encode() {
      encoded += 1;
    },
    async flush() {},
    close() {},
  };

  const okRes = await runExportFrameLoop({
    plan,
    encoder: fixedEncoder,
    yieldTick: async () => {},
    renderFrame: async (idx) => {
      fixedCtx.pixels.set(sceneRgba);
      const { sentinelBlank } = finalizeCompositeFrame({
        ctx: fixedCtx,
        drawCaptionsFn: (ctx) =>
          drawCaptions(ctx, captionWords, { width: 720, height: 1280, clear: false }),
        sampleSentinel: idx === 0,
        readSentinelProbe: (ctx) => classifyProbe(ctx.pixels),
      });
      if (idx === 0 && sentinelBlank) {
        throw new ExportError('render_blank', 'Should not be blank with clear:false');
      }
      return { close() {} };
    },
  });

  assert.equal(okRes.framesEncoded, plan.frames);
  assert.equal(encoded, plan.frames);
  assert.equal(fixedCtx.drewText.length, plan.frames);
});
