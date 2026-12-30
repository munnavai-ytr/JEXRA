import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CAPTION_ANIMS,
  CAPTION_BOX_COLORS,
  CAPTION_BOXES,
  CAPTION_FONT_SPECS,
  CAPTION_FONTS,
  CAPTION_OUTLINE_RATIOS,
  CAPTION_OUTLINES,
  drawCaptions,
  getCaptionDrawOptions,
  getCaptionPreset,
} from '../lib/render3d/index.ts';

function createMockCtx(opts = {}) {
  const events = [];
  const stack = [];
  const state = {
    font: '10px sans-serif',
    direction: 'ltr',
    textAlign: 'start',
    textBaseline: 'alphabetic',
    lineJoin: 'miter',
    miterLimit: 10,
    lineWidth: 1,
    strokeStyle: '#000000',
    fillStyle: '#000000',
    globalAlpha: 1,
  };

  const ctx = {
    get font() {
      return state.font;
    },
    set font(v) {
      state.font = v;
      events.push(['set:font', v]);
    },
    get direction() {
      return state.direction;
    },
    set direction(v) {
      state.direction = v;
    },
    get textAlign() {
      return state.textAlign;
    },
    set textAlign(v) {
      state.textAlign = v;
    },
    get textBaseline() {
      return state.textBaseline;
    },
    set textBaseline(v) {
      state.textBaseline = v;
    },
    get lineJoin() {
      return state.lineJoin;
    },
    set lineJoin(v) {
      state.lineJoin = v;
    },
    get miterLimit() {
      return state.miterLimit;
    },
    set miterLimit(v) {
      state.miterLimit = v;
    },
    get lineWidth() {
      return state.lineWidth;
    },
    set lineWidth(v) {
      state.lineWidth = v;
      events.push(['set:lineWidth', Number(v.toFixed(4))]);
    },
    get strokeStyle() {
      return state.strokeStyle;
    },
    set strokeStyle(v) {
      state.strokeStyle = v;
      events.push(['set:strokeStyle', v]);
    },
    get fillStyle() {
      return state.fillStyle;
    },
    set fillStyle(v) {
      state.fillStyle = v;
      events.push(['set:fillStyle', v]);
    },
    get globalAlpha() {
      return state.globalAlpha;
    },
    set globalAlpha(v) {
      state.globalAlpha = v;
      events.push(['set:globalAlpha', Number(v.toFixed(4))]);
    },
    clearRect(x, y, w, h) {
      events.push(['clearRect', x, y, w, h]);
    },
    save() {
      stack.push({ ...state });
      events.push(['save']);
    },
    restore() {
      const prev = stack.pop();
      if (prev) Object.assign(state, prev);
      events.push(['restore']);
    },
    measureText(text) {
      const m = /(\d+(?:\.\d+)?)px/.exec(state.font);
      const px = m ? Number(m[1]) : 16;
      const width = opts.charRatio ? text.length * px * opts.charRatio : text.length * px * 0.55;
      return {
        width,
        actualBoundingBoxAscent: opts.noMetrics ? undefined : px * 0.78,
        actualBoundingBoxDescent: opts.noMetrics ? undefined : px * 0.22,
      };
    },
    translate(x, y) {
      events.push(['translate', Number(x.toFixed(2)), Number(y.toFixed(2))]);
    },
    rotate(rad) {
      events.push(['rotate', Number(rad.toFixed(5))]);
    },
    scale(sx, sy) {
      events.push(['scale', Number(sx.toFixed(4)), Number(sy.toFixed(4))]);
    },
    beginPath() {
      events.push(['beginPath']);
    },
    moveTo(x, y) {
      events.push(['moveTo', Number(x.toFixed(2)), Number(y.toFixed(2))]);
    },
    lineTo(x, y) {
      events.push(['lineTo', Number(x.toFixed(2)), Number(y.toFixed(2))]);
    },
    quadraticCurveTo(cpx, cpy, x, y) {
      events.push([
        'quadraticCurveTo',
        Number(cpx.toFixed(2)),
        Number(cpy.toFixed(2)),
        Number(x.toFixed(2)),
        Number(y.toFixed(2)),
      ]);
    },
    closePath() {
      events.push(['closePath']);
    },
    fill() {
      events.push(['fill']);
    },
    strokeText(text, x, y) {
      events.push(['strokeText', text, x, y]);
    },
    fillText(text, x, y) {
      events.push(['fillText', text, x, y]);
    },
  };

  return { ctx, events };
}

test('drawCaptions emits exact baseline call sequence when look is absent', () => {
  const { ctx, events } = createMockCtx();
  drawCaptions(ctx, [{ text: 'Hello', progress: 0.1 }], {
    width: 1080,
    height: 1920,
    preset: 'default',
  });

  const ops = events.map((e) => e[0]);
  assert.deepEqual(ops, [
    'clearRect',
    'save',
    'set:font',
    'set:font',
    'translate',
    'scale',
    'set:lineWidth',
    'set:strokeStyle',
    'set:fillStyle',
    'strokeText',
    'fillText',
    'restore',
  ]);

  const translateEv = events.find((e) => e[0] === 'translate');
  assert.deepEqual(translateEv, ['translate', 540, 1344]);
  const scaleEv = events.find((e) => e[0] === 'scale');
  assert.ok(scaleEv && scaleEv[1] > 0.85 && scaleEv[1] <= 1);
  assert.equal(scaleEv[1], scaleEv[2]);
});

test('drawCaptions supports all caption fonts (Latin and Bengali script)', () => {
  assert.deepEqual([...CAPTION_FONTS], ['standard', 'modern', 'clean', 'light']);
  for (const fontId of CAPTION_FONTS) {
    const { ctx, events } = createMockCtx();
    drawCaptions(ctx, [{ text: 'বাংলা Title', progress: 0.5 }], {
      width: 720,
      height: 1280,
      preset: 'default',
      look: { font: fontId },
    });
    const lastFont = [...events].reverse().find((e) => e[0] === 'set:font');
    assert.ok(lastFont);
    const spec = CAPTION_FONT_SPECS[fontId];
    assert.ok(lastFont[1].startsWith(`${spec.fontWeight} `));
    assert.ok(lastFont[1].includes(spec.fontFamily));
  }
});

test('drawCaptions implements pop, fade, rise, and none word animations deterministically', () => {
  assert.deepEqual([...CAPTION_ANIMS], ['pop', 'fade', 'rise', 'none']);

  {
    const { ctx, events } = createMockCtx();
    drawCaptions(ctx, [{ text: 'Fade', progress: 0.125 }], {
      width: 720,
      height: 1280,
      look: { anim: 'fade' },
    });
    const alphaEv = events.find((e) => e[0] === 'set:globalAlpha');
    assert.deepEqual(alphaEv, ['set:globalAlpha', 0.5]);
    const scaleEv = events.find((e) => e[0] === 'scale');
    assert.deepEqual(scaleEv, ['scale', 1, 1]);
  }

  {
    const { ctx, events } = createMockCtx();
    drawCaptions(ctx, [{ text: 'Rise', progress: 0.15 }], {
      width: 720,
      height: 1280,
      look: { anim: 'rise' },
    });
    const translates = events.filter((e) => e[0] === 'translate');
    assert.equal(translates.length, 2);
    assert.ok(translates[1][2] > 0, 'rise animation shifts Y downward before reaching rest');
    const alphaEv = events.find((e) => e[0] === 'set:globalAlpha');
    assert.ok(alphaEv && alphaEv[1] > 0 && alphaEv[1] < 1);
  }

  {
    const { ctx, events } = createMockCtx();
    drawCaptions(ctx, [{ text: 'Still', progress: 0 }], {
      width: 720,
      height: 1280,
      look: { anim: 'none' },
    });
    assert.equal(events.some((e) => e[0] === 'set:globalAlpha'), false);
    assert.deepEqual(events.find((e) => e[0] === 'scale'), ['scale', 1, 1]);
  }
});

test('drawCaptions handles outline presets and smart white-on-light-box outline skip', () => {
  assert.deepEqual([...CAPTION_OUTLINES], ['none', 'thin', 'normal', 'thick']);

  {
    const { ctx, events } = createMockCtx();
    drawCaptions(ctx, [{ text: 'NoOutline', progress: 1 }], {
      width: 1000,
      height: 1000,
      look: { outline: 'none' },
    });
    assert.equal(events.some((e) => e[0] === 'strokeText'), false);
    assert.equal(events.some((e) => e[0] === 'fillText'), true);
  }

  {
    const { ctx, events } = createMockCtx();
    drawCaptions(ctx, [{ text: 'Thick', progress: 1 }], {
      width: 1000,
      height: 1000,
      preset: 'default',
      look: { outline: 'thick' },
    });
    const preset = getCaptionPreset('default');
    const expectedWidth = Number((1000 * preset.baseHeightRatio * CAPTION_OUTLINE_RATIOS.thick).toFixed(4));
    assert.deepEqual(events.find((e) => e[0] === 'set:lineWidth'), ['set:lineWidth', expectedWidth]);
  }

  // White text + light/yellow box drops implicit outline when look.outline is omitted
  for (const box of ['light', 'yellow']) {
    const { ctx, events } = createMockCtx();
    drawCaptions(ctx, [{ text: 'WhiteOnLight', progress: 1 }], {
      width: 720,
      height: 1280,
      preset: 'm-white-lower',
      look: { box },
    });
    assert.equal(events.some((e) => e[0] === 'strokeText'), false);
    assert.equal(events.some((e) => e[0] === 'fillText'), true);
  }

  // Explicit outline still draws on light box when requested
  {
    const { ctx, events } = createMockCtx();
    drawCaptions(ctx, [{ text: 'Explicit', progress: 1 }], {
      width: 720,
      height: 1280,
      preset: 'm-white-lower',
      look: { box: 'yellow', outline: 'thin' },
    });
    assert.equal(events.some((e) => e[0] === 'strokeText'), true);
  }
});

test('drawCaptions draws rounded background pill box before text when box !== none', () => {
  assert.deepEqual([...CAPTION_BOXES], ['none', 'dark', 'light', 'yellow']);
  for (const box of ['dark', 'light', 'yellow']) {
    const { ctx, events } = createMockCtx();
    drawCaptions(ctx, [{ text: 'Boxed', progress: 1 }], {
      width: 720,
      height: 1280,
      look: { box },
    });

    const beginIdx = events.findIndex((e) => e[0] === 'beginPath');
    const fillIdx = events.findIndex((e) => e[0] === 'fill');
    const textIdx = events.findIndex((e) => e[0] === 'fillText');
    assert.ok(beginIdx >= 0 && fillIdx > beginIdx && textIdx > fillIdx);
    assert.equal(events.filter((e) => e[0] === 'quadraticCurveTo').length, 4);
    assert.deepEqual(events[beginIdx - 1], ['set:fillStyle', CAPTION_BOX_COLORS[box]]);
  }
});

test('drawCaptions applies basic dx/dy, zoom, and rotate transforms cleanly', () => {
  const { ctx, events } = createMockCtx();
  drawCaptions(ctx, [{ text: 'Moved', progress: 1 }], {
    width: 1000,
    height: 1000,
    preset: 'default',
    look: { dx: 0.2, dy: -0.1, zoom: 1.5, rotate: 30, anim: 'none' },
  });

  assert.deepEqual(events.find((e) => e[0] === 'translate'), ['translate', 700, 600]);
  assert.deepEqual(events.find((e) => e[0] === 'rotate'), [
    'rotate',
    Number(((30 * Math.PI) / 180).toFixed(5)),
  ]);
  assert.deepEqual(events.find((e) => e[0] === 'scale'), ['scale', 1.5, 1.5]);

  for (const deg of [90, 180, -180]) {
    const r = createMockCtx();
    drawCaptions(r.ctx, [{ text: 'Turned', progress: 1 }], {
      width: 1000,
      height: 1000,
      preset: 'default',
      look: { rotate: deg, anim: 'none' },
    });
    assert.deepEqual(r.events.find((e) => e[0] === 'rotate'), [
      'rotate',
      Number(((deg * Math.PI) / 180).toFixed(5)),
    ]);
  }
});

test('getCaptionDrawOptions forwards captions.look when present and omits when absent', () => {
  const plain = getCaptionDrawOptions(720, 1280, {
    captions: { mode: 'words', words: [], stylePreset: 'default' },
  });
  assert.equal('look' in plain, false);

  const styled = getCaptionDrawOptions(
    1080,
    1920,
    {
      captions: {
        mode: 'words',
        words: [],
        stylePreset: 'l-yellow-lower',
        look: { font: 'modern', box: 'dark', zoom: 1.25 },
      },
    },
    true
  );
  assert.equal(styled.width, 1080);
  assert.equal(styled.height, 1920);
  assert.equal(styled.preset, 'l-yellow-lower');
  assert.equal(styled.clear, true);
  assert.deepEqual(styled.look, { font: 'modern', box: 'dark', zoom: 1.25 });
});
