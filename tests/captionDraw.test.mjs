import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CAPTION_ANIMS,
  CAPTION_BOX_COLORS,
  CAPTION_BOXES,
  CAPTION_FONT_SPECS,
  CAPTION_FONTS,
  CAPTION_IN_WINDOW_MAX,
  CAPTION_OUT_ANIMS,
  CAPTION_OUT_WINDOW_MAX,
  CAPTION_OUTLINE_RATIOS,
  CAPTION_OUTLINES,
  computeGraphemeReveal,
  computeInAnimWindow,
  computeOutAnimWindow,
  computeTypewriterClipRect,
  drawCaptions,
  evalCaptionAnim,
  getCaptionDrawOptions,
  getCaptionPreset,
  segmentGraphemes,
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
    rect(x, y, w, h) {
      events.push([
        'rect',
        Number(x.toFixed(2)),
        Number(y.toFixed(2)),
        Number(w.toFixed(2)),
        Number(h.toFixed(2)),
      ]);
    },
    clip() {
      events.push(['clip']);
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
  assert.deepEqual([...CAPTION_ANIMS], [
    'none',
    'fade',
    'pop',
    'rise',
    'drop',
    'slide_left',
    'slide_right',
    'zoom_in',
    'bounce',
    'spin',
    'typewriter',
  ]);
  assert.deepEqual([...CAPTION_OUT_ANIMS], [
    'none',
    'fade',
    'shrink',
    'slide_up',
    'slide_down',
    'zoom_out',
    'spin',
  ]);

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

test('caption animation windows obey max caps and never overlap across speeds', () => {
  for (const speed of [0.5, 0.75, 1, 1.5, 2]) {
    for (const animIn of CAPTION_ANIMS) {
      const inWin = computeInAnimWindow(animIn, speed);
      assert.ok(inWin >= 0 && inWin <= CAPTION_IN_WINDOW_MAX + 1e-9);
      for (const animOut of CAPTION_OUT_ANIMS) {
        const outWin = computeOutAnimWindow(animOut, speed);
        assert.ok(outWin >= 0 && outWin <= CAPTION_OUT_WINDOW_MAX + 1e-9);
        assert.ok(inWin + outWin <= 1 + 1e-9, `${animIn}+${animOut} at ${speed}x must not overlap`);
      }
    }
  }

  // Slow typewriter In caps cleanly at 0.6, slow Out caps cleanly at 0.4
  assert.equal(computeInAnimWindow('typewriter', 0.5), CAPTION_IN_WINDOW_MAX);
  assert.equal(computeOutAnimWindow('fade', 0.5), CAPTION_OUT_WINDOW_MAX);
  // Fast 2x shortens both windows proportionally
  assert.equal(computeInAnimWindow('fade', 2), 0.125);
  assert.equal(computeOutAnimWindow('fade', 2), 0.125);

  // Even on a very short word (0.2s), progress mid-point (0.6) stays settled when In+Out combine
  const mid = evalCaptionAnim({
    anim: 'zoom_in',
    animOut: 'slide_down',
    speed: 0.5,
    progress: 0.6,
  });
  assert.equal(mid.scale, 1);
  assert.equal(mid.alpha, 1);
  assert.equal(mid.offsetX, 0);
  assert.equal(mid.offsetY, 0);
  assert.equal(mid.rotationRad, 0);
  assert.equal(mid.reveal, 1);
});

test('all 11 In and 7 Out caption animations render finite transforms and support combined In+Out', () => {
  for (const animIn of CAPTION_ANIMS) {
    for (const animOut of CAPTION_OUT_ANIMS) {
      for (const progress of [0, 0.15, 0.6, 0.85, 1]) {
        const t = evalCaptionAnim({ anim: animIn, animOut, speed: 1, progress });
        assert.ok(Number.isFinite(t.scale) && t.scale > 0);
        assert.ok(Number.isFinite(t.alpha) && t.alpha >= 0 && t.alpha <= 1);
        assert.ok(Number.isFinite(t.offsetX));
        assert.ok(Number.isFinite(t.offsetY));
        assert.ok(Number.isFinite(t.rotationRad));
        assert.ok(Number.isFinite(t.reveal) && t.reveal >= 0 && t.reveal <= 1);
      }
    }
  }

  // Verify spin In/Out apply rotation
  const spinIn = evalCaptionAnim({ anim: 'spin', progress: 0.05 });
  assert.ok(spinIn.rotationRad < 0);
  const spinOut = evalCaptionAnim({ anim: 'none', animOut: 'spin', progress: 0.95 });
  assert.ok(spinOut.rotationRad > 0);
});

test('typewriter uses grapheme clusters, clips full shaped text with outline padding, and reverses for RTL', () => {
  // Bengali conjunct stays intact as fewer graphemes than UTF-16 code units
  const bengali = 'প্রিয়';
  const bnClusters = segmentGraphemes(bengali);
  assert.ok(bnClusters.length > 0 && bnClusters.length < bengali.length);
  const bnMid = computeGraphemeReveal(bengali, 0.5);
  assert.ok(bnMid.visibleCount > 0 && bnMid.visibleCount < bnMid.total);

  // LTR clip starts from left edge including outline stroke padding
  const ltrClip = computeTypewriterClipRect({
    fullW: 200,
    prefixW: 100,
    visibleCount: 2,
    total: 4,
    textH: 48,
    fontPx: 48,
    lineWidth: 10,
    direction: 'ltr',
  });
  assert.ok(ltrClip.x < -100, 'LTR clip includes left outline padding');
  assert.ok(ltrClip.width > 100 && ltrClip.width < 200);

  // RTL clip anchors on the right edge and reveals leftward
  const rtlClip = computeTypewriterClipRect({
    fullW: 200,
    prefixW: 80,
    visibleCount: 2,
    total: 5,
    textH: 48,
    fontPx: 48,
    lineWidth: 10,
    direction: 'rtl',
  });
  assert.ok(rtlClip.x > -100 && rtlClip.x < 100);
  assert.ok(rtlClip.x + rtlClip.width > 100, 'RTL clip includes right outline padding');

  // drawCaptions clips and STILL draws the full shaped Bengali & Arabic strings (never substrings)
  for (const sample of [bengali, 'مرحبا', 'Hello']) {
    const { ctx, events } = createMockCtx();
    drawCaptions(ctx, [{ text: sample, progress: 0.35 }], {
      width: 720,
      height: 1280,
      look: { anim: 'typewriter', outline: 'thick' },
    });
    assert.equal(events.some((e) => e[0] === 'clip'), true);
    const fill = events.find((e) => e[0] === 'fillText');
    const stroke = events.find((e) => e[0] === 'strokeText');
    assert.equal(fill?.[1], sample);
    assert.equal(stroke?.[1], sample);

    const empty = createMockCtx();
    drawCaptions(empty.ctx, [{ text: sample, progress: 0 }], {
      width: 720,
      height: 1280,
      look: { anim: 'typewriter', outline: 'thick' },
    });
    assert.equal(empty.events.some((e) => e[0] === 'fillText'), false);
  }
});

