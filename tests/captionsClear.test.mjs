import test from 'node:test';
import assert from 'node:assert/strict';
import { drawCaptions, getCaptionDrawOptions } from '../lib/render3d/index.ts';

function makeRecordingCtx() {
  const calls = [];
  const ctx = {
    font: '',
    direction: 'inherit',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    lineJoin: 'miter',
    miterLimit: 10,
    lineWidth: 1,
    strokeStyle: '#000',
    fillStyle: '#fff',
    clearRect(x, y, w, h) {
      calls.push(['clearRect', x, y, w, h]);
    },
    save() {
      calls.push(['save']);
    },
    measureText(text) {
      return { width: text.length * 16 };
    },
    translate(x, y) {
      calls.push(['translate', x, y]);
    },
    scale(sx, sy) {
      calls.push(['scale', sx, sy]);
    },
    strokeText(text, x, y) {
      calls.push(['strokeText', text, x, y]);
    },
    fillText(text, x, y) {
      calls.push(['fillText', text, x, y]);
    },
    restore() {
      calls.push(['restore']);
    },
  };
  return { ctx, calls };
}

test('drawCaptions clears once by default (Preview overlay), skips clearRect when clear:false, and makes no calls for empty words with clear:false', () => {
  const words = [{ text: 'Hello', progress: 0.5, wordIndex: 0 }];

  // 1. Default (Preview overlay behavior) calls clearRect once
  const preview = makeRecordingCtx();
  drawCaptions(preview.ctx, words, { width: 720, height: 1280 });
  const previewClears = preview.calls.filter((c) => c[0] === 'clearRect');
  assert.equal(previewClears.length, 1);
  assert.deepEqual(previewClears[0], ['clearRect', 0, 0, 720, 1280]);
  assert.equal(
    preview.calls.some((c) => c[0] === 'fillText' && c[1] === 'Hello'),
    true
  );

  // 2. Composite canvas (clear: false) skips clearRect and still draws text
  const composite = makeRecordingCtx();
  drawCaptions(composite.ctx, words, { width: 720, height: 1280, clear: false });
  assert.equal(
    composite.calls.some((c) => c[0] === 'clearRect'),
    false
  );
  assert.equal(
    composite.calls.some((c) => c[0] === 'strokeText' && c[1] === 'Hello'),
    true
  );
  assert.equal(
    composite.calls.some((c) => c[0] === 'fillText' && c[1] === 'Hello'),
    true
  );

  // 3. Empty or undefined words with clear: false makes zero calls at all
  const emptyList = makeRecordingCtx();
  drawCaptions(emptyList.ctx, [], { width: 720, height: 1280, clear: false });
  assert.equal(emptyList.calls.length, 0);

  const undefList = makeRecordingCtx();
  drawCaptions(undefList.ctx, undefined, { width: 720, height: 1280, clear: false });
  assert.equal(undefList.calls.length, 0);
});

test('getCaptionDrawOptions omits clear by default and forwards explicit false for composite export', () => {
  const spec = { captions: { stylePreset: 'default' } };
  const previewOpts = getCaptionDrawOptions(720, 1280, spec);
  assert.equal(previewOpts.clear, undefined);

  const exportOpts = getCaptionDrawOptions(720, 1280, spec, false);
  assert.equal(exportOpts.clear, false);
});
