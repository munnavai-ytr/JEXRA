import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CAPTION_PHRASE_STYLE_IDS,
  SAMPLE_ORBIT_CUBE,
  buildCaptionPhrases,
  createRegistry,
  evaluateCaptionsAt,
  evaluateFrame,
  isValidCaptionPhraseStyleId,
  registerCoreModules,
  retimeSpec,
  validateSpec,
} from '../lib/engine/index.ts';
import {
  applyCaptionOps,
  isNoopChange,
  preserveManualSettingsAfterAiEdit,
} from '../lib/edit/index.ts';
import {
  BIG_WORD_COLORS,
  CAPTION_PHRASE_STYLE_LABELS,
  PHRASE_DEFAULT_STROKE_RATIO,
  PHRASE_FONT_SIZE_SCALE,
  PHRASE_STYLE_DEFAULT_FONTS,
  PHRASE_STYLE_LINE_HEIGHT,
  PHRASE_STYLE_SECONDARY_FONTS,
  POWER_WORD_COLORS,
  collectRequiredCaptionFontLoads,
  computeCaptionBoundsForSpec,
  computeCaptionLayout,
  drawCaptions,
  findImportantWordIndex,
  getCaptionDrawOptions,
  getCaptionFontRequests,
  getPhraseStyleSecondaryFontId,
  matchPhraseEmoji,
  resolveFontConfig,
} from '../lib/render3d/index.ts';
import fs from 'node:fs';

function foregroundFills(events) {
  return events.filter((e) => e[0] === 'fillText' && e[2] !== 'rgba(11,11,16,0.38)');
}

function shadowFills(events) {
  return events.filter((e) => e[0] === 'fillText' && e[2] === 'rgba(11,11,16,0.38)');
}

function mockAddColorStop(offset, color) {
  this.stops.push([offset, color]);
}

function createPhraseMockCtx(opts = {}) {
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
    shadowBlur: 0,
  };

  let curTransform = { tx: 0, ty: 0, sx: 1, sy: 1 };
  const transformStack = [];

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
      events.push(['set:lineWidth', Number(v.toFixed(3))]);
    },
    get strokeStyle() {
      return state.strokeStyle;
    },
    set strokeStyle(v) {
      state.strokeStyle = v;
    },
    get fillStyle() {
      return state.fillStyle;
    },
    set fillStyle(v) {
      state.fillStyle = v;
    },
    get globalAlpha() {
      return state.globalAlpha;
    },
    set globalAlpha(v) {
      state.globalAlpha = v;
    },
    get shadowBlur() {
      return state.shadowBlur;
    },
    set shadowBlur(v) {
      state.shadowBlur = v;
      events.push(['set:shadowBlur', v]);
    },
    clearRect(x, y, w, h) {
      events.push(['clearRect', x, y, w, h]);
    },
    save() {
      stack.push({ ...state });
      transformStack.push({ ...curTransform });
      events.push(['save']);
    },
    restore() {
      const prev = stack.pop();
      if (prev) Object.assign(state, prev);
      const prevT = transformStack.pop();
      if (prevT) curTransform = prevT;
      events.push(['restore']);
    },
    measureText(text) {
      const m = /(\d+(?:\.\d+)?)px/.exec(state.font);
      const px = m ? Number(m[1]) : 16;
      const ratio = opts.charRatio ?? 0.55;
      return {
        width: text.length * px * ratio,
        actualBoundingBoxAscent: px * 0.78,
        actualBoundingBoxDescent: px * 0.22,
      };
    },
    translate(x, y) {
      curTransform = {
        ...curTransform,
        tx: curTransform.tx + x * curTransform.sx,
        ty: curTransform.ty + y * curTransform.sy,
      };
      events.push(['translate', Number(x.toFixed(2)), Number(y.toFixed(2))]);
    },
    rotate(rad) {
      events.push(['rotate', Number(rad.toFixed(5))]);
    },
    scale(sx, sy) {
      curTransform = {
        ...curTransform,
        sx: curTransform.sx * sx,
        sy: curTransform.sy * sy,
      };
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
    quadraticCurveTo() {},
    closePath() {},
    rect(x, y, w, h) {
      events.push(['rect', Number(x.toFixed(2)), Number(y.toFixed(2)), Number(w.toFixed(2)), Number(h.toFixed(2))]);
    },
    clip() {
      events.push(['clip']);
    },
    createLinearGradient(x0, y0, x1, y1) {
      const stops = [];
      return {
        __gradient: true,
        x0,
        y0,
        x1,
        y1,
        stops,
        addColorStop: mockAddColorStop,
      };
    },
    fill() {
      events.push(['fill', state.fillStyle]);
    },
    strokeText(text) {
      events.push([
        'strokeText',
        text,
        state.strokeStyle,
        Number(state.globalAlpha.toFixed(3)),
        Number(state.lineWidth.toFixed(2)),
      ]);
    },
    fillText(text) {
      events.push([
        'fillText',
        text,
        state.fillStyle,
        Number(state.globalAlpha.toFixed(3)),
        Number(curTransform.tx.toFixed(2)),
        Number(curTransform.ty.toFixed(2)),
        state.font,
      ]);
    },
  };

  return { ctx, events };
}

function makeSpecWithWords(words, phraseStyle) {
  const spec = structuredClone(SAMPLE_ORBIT_CUBE);
  spec.meta.durationSec = 10;
  spec.scenes = [{ ...spec.scenes[0], start: 0, dur: 10 }];
  spec.captions = {
    mode: 'words',
    words,
    ...(phraseStyle ? { phraseStyle } : {}),
  };
  return spec;
}

test('validateSpec keeps valid captions.phraseStyle and words[i].phraseStyle and drops only unknown style ids', () => {
  const reg = createRegistry();
  registerCoreModules(reg);

  const validSpec = makeSpecWithWords(
    [
      { t0: 0, t1: 0.4, text: 'One', brk: true, phraseStyle: 'yellow_word' },
      { t0: 0.4, t1: 0.8, text: 'Two', phraseStyle: 'yellow_word' },
    ],
    'box_pop'
  );
  const resValid = validateSpec(validSpec, reg);
  assert.equal(resValid.ok, true);
  assert.equal(resValid.fixed.length, 0);
  assert.equal(resValid.spec?.captions.phraseStyle, 'box_pop');
  assert.equal(resValid.spec?.captions.words?.[0].phraseStyle, 'yellow_word');
  assert.equal(resValid.spec?.captions.words?.[1].phraseStyle, 'yellow_word');

  const unknownSpec = structuredClone(validSpec);
  unknownSpec.captions.phraseStyle = 'not_a_real_style';
  unknownSpec.captions.words[0].phraseStyle = 'bad_word_style';
  const resUnknown = validateSpec(unknownSpec, reg);
  assert.equal(resUnknown.ok, true);
  assert.equal(resUnknown.spec?.captions.phraseStyle, undefined);
  assert.equal(resUnknown.spec?.captions.words?.[0].phraseStyle, undefined);
  assert.equal(resUnknown.spec?.captions.words?.[1].phraseStyle, 'yellow_word');
  assert.ok(resUnknown.fixed.some((f) => f.includes('captions.phraseStyle')));
  assert.ok(resUnknown.fixed.some((f) => f.includes('captions.words[0].phraseStyle')));
});

test('phraseStyle is preserved across retime, captionOps, AI rebuilds, and noop comparison', () => {
  const baseSpec = makeSpecWithWords(
    [
      { t0: 0, t1: 0.5, text: 'Hello', brk: true, phraseStyle: 'emoji_pop' },
      { t0: 0.5, t1: 1.0, text: 'world', phraseStyle: 'emoji_pop' },
      { t0: 1.2, t1: 1.7, text: 'again', brk: true },
    ],
    'yellow_word'
  );

  // applyCaptionOps preserves word & caption phraseStyle across split/move/retime/replace/phrase_style
  const splitRes = applyCaptionOps(
    baseSpec.captions,
    [{ op: 'split', lineIndex: 0, playheadTimeSec: 0.5 }],
    { durationSec: 10 }
  );
  assert.equal(splitRes.ok, true);
  assert.equal(splitRes.captions.phraseStyle, 'yellow_word');
  assert.equal(splitRes.captions.words?.[0].phraseStyle, 'emoji_pop');
  assert.equal(splitRes.captions.words?.[1].phraseStyle, 'emoji_pop');

  const retimeRes = applyCaptionOps(
    baseSpec.captions,
    [{ op: 'retime', lineIndex: 0, t0: 0.1, t1: 1.1 }],
    { durationSec: 10 }
  );
  assert.equal(retimeRes.ok, true);
  assert.equal(retimeRes.captions.words?.[0].phraseStyle, 'emoji_pop');
  assert.equal(retimeRes.captions.words?.[1].phraseStyle, 'emoji_pop');

  const styleChangeRes = applyCaptionOps(
    baseSpec.captions,
    [{ op: 'phrase_style', phraseStyle: 'black_bar' }],
    { durationSec: 10 }
  );
  assert.equal(styleChangeRes.ok, true);
  assert.equal(styleChangeRes.captions.phraseStyle, 'black_bar');
  // Default applyToAll clears individual word overrides
  assert.equal(styleChangeRes.captions.words?.[0].phraseStyle, undefined);
  assert.equal(
    isNoopChange(
      { spec: baseSpec },
      { spec: { ...baseSpec, captions: styleChangeRes.captions } }
    ),
    false
  );

  // retimeSpec preserves captions.phraseStyle and aligned word phraseStyle
  const retimed = retimeSpec(
    baseSpec,
    {
      words: baseSpec.captions.words,
      beatSpans: [{ id: baseSpec.scenes[0].beatId ?? 'b1', t0: 0, t1: 2 }],
    },
    { assetId: 'v1', mime: 'audio/mp3', bytes: 1000, audioDurationSec: 4, offsetSec: 0.2 }
  );
  assert.equal(retimed.spec.captions.phraseStyle, 'yellow_word');
  assert.equal(retimed.spec.captions.words?.[0].phraseStyle, 'emoji_pop');

  // preserveManualSettingsAfterAiEdit preserves phraseStyle
  const rebuilt = makeSpecWithWords([{ t0: 0, t1: 1, text: 'Fresh' }]);
  const preserved = preserveManualSettingsAfterAiEdit(baseSpec, rebuilt);
  assert.equal(preserved.captions.phraseStyle, 'yellow_word');
});

test('applyCaptionOps phrase_style respects Apply to all checked and unchecked, including clearing single caption', () => {
  const words = [
    { t0: 0, t1: 0.4, text: 'First', brk: true },
    { t0: 0.4, t1: 0.8, text: 'line' },
    { t0: 1.0, t1: 1.4, text: 'Second', brk: true },
    { t0: 1.4, t1: 1.8, text: 'line' },
  ];

  // 1) Unchecked: apply only to selected line (indices 2..4)
  const singleRes = applyCaptionOps(
    { mode: 'words', words, phraseStyle: 'yellow_word' },
    [
      {
        op: 'phrase_style',
        phraseStyle: 'box_pop',
        applyToAll: false,
        wordStartIndex: 2,
        wordEndIndex: 4,
      },
    ],
    { durationSec: 10 }
  );
  assert.equal(singleRes.ok, true);
  assert.equal(singleRes.captions.phraseStyle, 'yellow_word');
  assert.equal(singleRes.captions.words?.[0].phraseStyle, undefined);
  assert.equal(singleRes.captions.words?.[2].phraseStyle, 'box_pop');
  assert.equal(singleRes.captions.words?.[3].phraseStyle, 'box_pop');

  // 2) Checked: applyToAll sets global and clears all per-word overrides
  const allRes = applyCaptionOps(
    singleRes.captions,
    [{ op: 'phrase_style', phraseStyle: 'blue_word', applyToAll: true }],
    { durationSec: 10 }
  );
  assert.equal(allRes.ok, true);
  assert.equal(allRes.captions.phraseStyle, 'blue_word');
  for (const w of allRes.captions.words ?? []) {
    assert.equal(w.phraseStyle, undefined);
  }

  // 3) Unchecked + None when a global style exists: selected caption becomes None, other captions keep blue_word
  const clearSingleRes = applyCaptionOps(
    allRes.captions,
    [
      {
        op: 'phrase_style',
        phraseStyle: null,
        applyToAll: false,
        wordStartIndex: 0,
        wordEndIndex: 2,
      },
    ],
    { durationSec: 10 }
  );
  assert.equal(clearSingleRes.ok, true);
  assert.equal(clearSingleRes.captions.phraseStyle, undefined);
  assert.equal(clearSingleRes.captions.words?.[0].phraseStyle, undefined);
  assert.equal(clearSingleRes.captions.words?.[1].phraseStyle, undefined);
  assert.equal(clearSingleRes.captions.words?.[2].phraseStyle, 'blue_word');
  assert.equal(clearSingleRes.captions.words?.[3].phraseStyle, 'blue_word');
});

test('buildCaptionPhrases splits lines >4 words into 2-4 word chunks, respects brk, splits >2 rows at 85% width, and hides on silences >1s', () => {
  // 1) Long line (9 words) splits balanced into 3+3+3 (all within 2..4 words)
  const nineWords = Array.from({ length: 9 }, (_, i) => ({
    t0: i * 0.3,
    t1: (i + 1) * 0.3,
    text: `w${i + 1}`,
    ...(i === 0 ? { brk: true } : {}),
  }));
  const chunks9 = buildCaptionPhrases(nineWords, { globalPhraseStyle: 'yellow_word' });
  assert.equal(chunks9.length, 3);
  assert.deepEqual(
    chunks9.map((c) => c.words.length),
    [3, 3, 3]
  );

  // 2) Respects brk flag between short lines
  const withBrk = [
    { t0: 0, t1: 0.4, text: 'First', brk: true },
    { t0: 0.4, t1: 0.8, text: 'line' },
    { t0: 0.8, t1: 1.2, text: 'Second', brk: true },
    { t0: 1.2, t1: 1.6, text: 'line' },
  ];
  const brkPhrases = buildCaptionPhrases(withBrk);
  assert.equal(brkPhrases.length, 2);
  assert.deepEqual(
    brkPhrases[0].words.map((w) => w.text),
    ['First', 'line']
  );
  assert.deepEqual(
    brkPhrases[1].words.map((w) => w.text),
    ['Second', 'line']
  );

  // 3) Width split when 4 words would overflow 2 rows at 85% width
  const wideWords = [
    { t0: 0, t1: 0.4, text: 'SuperlongwordA' },
    { t0: 0.4, t1: 0.8, text: 'SuperlongwordB' },
    { t0: 0.8, t1: 1.2, text: 'SuperlongwordC' },
    { t0: 1.2, t1: 1.6, text: 'SuperlongwordD' },
  ];
  const widthSplit = buildCaptionPhrases(wideWords, {
    maxRowWidthPx: 100,
    maxRows: 2,
    spaceWidthPx: 10,
    measureWordWidth: () => 80, // 1 word per row => max 2 words fit in 2 rows
  });
  assert.equal(widthSplit.length, 2);
  assert.deepEqual(
    widthSplit.map((p) => p.words.length),
    [2, 2]
  );

  // 4) Stays visible across <=1s gap, hides across >1s silence
  const timed = [
    { t0: 0, t1: 0.5, text: 'Hello' },
    { t0: 0.5, t1: 1.0, text: 'world' },
    { t0: 1.6, t1: 2.0, text: 'Short', brk: true },
    { t0: 2.0, t1: 2.4, text: 'gap' },
    { t0: 4.0, t1: 4.5, text: 'After', brk: true },
    { t0: 4.5, t1: 5.0, text: 'silence' },
  ];
  const spec = makeSpecWithWords(timed, 'yellow_word');
  // Gap 1.0 -> 1.6 is 0.6s (<= 1s): phrase 1 stays visible at t=1.3
  const atShortGap = evaluateCaptionsAt(spec, 1.3);
  assert.ok(atShortGap && atShortGap.length === 2);
  assert.equal(atShortGap[0].text, 'Hello');

  // Gap 2.4 -> 4.0 is 1.6s (> 1s): hidden during silence at t=3.2
  const atLongSilence = evaluateCaptionsAt(spec, 3.2);
  assert.equal(atLongSilence, undefined);

  // Active word index inside phrase advances cleanly
  const atWord2 = evaluateCaptionsAt(spec, 0.7);
  assert.ok(atWord2 && atWord2[0].activePhraseIndex === 1);
  assert.equal(atWord2[0].active, false);
  assert.equal(atWord2[1].active, true);
});

test('no phraseStyle preserves exact 1-word evaluateCaptionsAt and drawCaptions behavior', () => {
  const words = [
    { t0: 0, t1: 0.5, text: 'First' },
    { t0: 0.6, t1: 1.1, text: 'Second' },
  ];
  const legacySpec = makeSpecWithWords(words);
  const atFirst = evaluateCaptionsAt(legacySpec, 0.25);
  assert.ok(atFirst && atFirst.length === 1);
  assert.equal(atFirst[0].text, 'First');
  assert.equal('phraseStyle' in atFirst[0], false);

  // Gap in legacy mode stays undefined
  assert.equal(evaluateCaptionsAt(legacySpec, 0.55), undefined);
});

test('when phrase style is active look.box is ignored, and look.box still works when phrase style is None', () => {
  const words = [
    { text: 'আমার', wordIndex: 0, progress: 1, active: false, activePhraseIndex: 1, phraseProgress: 0.45 },
    { text: 'ভালোবাসা', wordIndex: 1, progress: 0.45, active: true, activePhraseIndex: 1, phraseProgress: 0.45 },
    { text: 'বাংলা', wordIndex: 2, progress: 0, active: false, activePhraseIndex: 1, phraseProgress: 0.45 },
  ];

  // Every phrase style ignores look.box ('dark' / 'yellow')
  for (const styleId of CAPTION_PHRASE_STYLE_IDS) {
    const plain = createPhraseMockCtx();
    drawCaptions(plain.ctx, words, {
      width: 720,
      height: 1280,
      look: { anim: 'none' },
      phraseStyle: styleId,
    });

    for (const box of ['dark', 'yellow']) {
      const withBox = createPhraseMockCtx();
      drawCaptions(withBox.ctx, words, {
        width: 720,
        height: 1280,
        look: { anim: 'none', box },
        phraseStyle: styleId,
      });
      assert.deepEqual(
        withBox.events,
        plain.events,
        `${styleId} must ignore look.box="${box}"`
      );
    }

    const fills = plain.events.filter((e) => e[0] === 'fill');
    if (
      styleId === 'black_bar' ||
      styleId === 'box_pop' ||
      styleId === 'marker' ||
      styleId === 'chat_bubble' ||
      styleId === 'underline_swipe'
    ) {
      assert.ok(fills.length >= 1, `${styleId} must draw its own box/shape`);
    } else if (styleId !== 'typing') {
      assert.equal(fills.length, 0, `${styleId} must not draw any background box`);
    }
  }

  // Legacy None mode keeps look.box working
  const legacyDark = createPhraseMockCtx();
  drawCaptions(
    legacyDark.ctx,
    [{ text: 'Hello', wordIndex: 0, progress: 0.5 }],
    { width: 720, height: 1280, look: { anim: 'none', box: 'dark' } }
  );
  assert.equal(
    legacyDark.events.some((e) => e[0] === 'fill' && e[1] === 'rgba(0,0,0,0.6)'),
    true
  );
});

test('all 21 phrase styles render deterministically with upgraded design rules (1.2x scale, 0.14 stroke, double-draw white shadow, no shadowBlur)', () => {
  assert.equal(CAPTION_PHRASE_STYLE_IDS.length, 21);
  assert.equal(PHRASE_FONT_SIZE_SCALE, 1.2);
  assert.equal(PHRASE_STYLE_LINE_HEIGHT, 1.2);
  assert.equal(PHRASE_DEFAULT_STROKE_RATIO, 0.14);

  for (const id of CAPTION_PHRASE_STYLE_IDS) {
    assert.equal(isValidCaptionPhraseStyleId(id), true);
    assert.ok(CAPTION_PHRASE_STYLE_LABELS[id]);
  }

  const words = [
    { text: 'আমার', wordIndex: 0, progress: 1, active: false, activePhraseIndex: 1, phraseProgress: 0.45 },
    { text: 'ভালোবাসা', wordIndex: 1, progress: 0.45, active: true, activePhraseIndex: 1, phraseProgress: 0.45 },
    { text: 'বাংলা', wordIndex: 2, progress: 0, active: false, activePhraseIndex: 1, phraseProgress: 0.45 },
  ];

  for (const styleId of CAPTION_PHRASE_STYLE_IDS) {
    const { ctx, events } = createPhraseMockCtx();
    const spec = makeSpecWithWords([], styleId);
    spec.captions.look = { anim: 'fade' };
    const opts = getCaptionDrawOptions(720, 1280, spec, false);
    assert.equal(opts.phraseStyle, styleId);

    drawCaptions(ctx, words, opts);
    assert.equal(
      events.some((e) => e[0] === 'set:shadowBlur'),
      false,
      `${styleId} must never use shadowBlur`
    );
    assert.ok(foregroundFills(events).length > 0, `${styleId} must draw foreground text`);
  }

  // White phrase text uses 0.14 stroke ratio and soft offset shadow via double-draw
  {
    const { ctx, events } = createPhraseMockCtx();
    drawCaptions(ctx, words, {
      width: 720,
      height: 1280,
      look: { anim: 'none' },
      phraseStyle: 'yellow_word',
    });
    const whiteFills = foregroundFills(events).filter((e) => e[2] === '#ffffff');
    const shadows = shadowFills(events);
    assert.equal(whiteFills.length, 2);
    assert.equal(shadows.length, 2);
    const fontMatch = /(\d+(?:\.\d+)?)px/.exec(whiteFills[0][6]);
    const drawnPx = fontMatch ? Number(fontMatch[1]) : 0;
    const firstStroke = events.find((e) => e[0] === 'strokeText');
    assert.ok(firstStroke && Math.abs(firstStroke[4] - drawnPx * 0.14) < 0.3);

    const shortCtx = createPhraseMockCtx();
    drawCaptions(
      shortCtx.ctx,
      [
        { text: 'Hi', wordIndex: 0, progress: 1, active: false, activePhraseIndex: 1, phraseProgress: 0.5 },
        { text: 'ya', wordIndex: 1, progress: 0.5, active: true, activePhraseIndex: 1, phraseProgress: 0.5 },
      ],
      { width: 720, height: 1280, look: { anim: 'none' }, phraseStyle: 'yellow_word' }
    );
    const shortPxMatch = /(\d+(?:\.\d+)?)px/.exec(foregroundFills(shortCtx.events)[0][6]);
    const shortDrawnPx = shortPxMatch ? Number(shortPxMatch[1]) : 0;
    const expectedBasePx = 1280 * 0.075 * 1.2; // 115.2px
    assert.ok(
      Math.abs(shortDrawnPx - expectedBasePx) < 0.5,
      `expected ~20% larger base font (${expectedBasePx}px), got ${shortDrawnPx}px`
    );
  }

  // Spot-check big_word colour rotation white -> pink -> cyan
  for (let idx = 0; idx < 3; idx += 1) {
    const { ctx, events } = createPhraseMockCtx();
    drawCaptions(
      ctx,
      [{ text: `Word${idx}`, wordIndex: idx, progress: 0.5, active: true, activePhraseIndex: 0, phraseProgress: 0.5 }],
      { width: 720, height: 1280, phraseStyle: 'big_word' }
    );
    const fill = foregroundFills(events)[0];
    assert.equal(fill?.[2], BIG_WORD_COLORS[idx]);
  }

  // Spot-check dim_to_white: unspoken word rendered at 0.35 alpha
  {
    const { ctx, events } = createPhraseMockCtx();
    drawCaptions(ctx, words, {
      width: 720,
      height: 1280,
      look: { anim: 'none' },
      phraseStyle: 'dim_to_white',
    });
    const fills = foregroundFills(events);
    assert.equal(fills.length, 3);
    assert.equal(fills[0][3], 1);
    assert.equal(fills[1][3], 1);
    assert.equal(fills[2][3], 0.35);
  }

  // Spot-check marker: active word uses dark fill without black outline
  {
    const { ctx, events } = createPhraseMockCtx();
    drawCaptions(ctx, words, {
      width: 720,
      height: 1280,
      look: { anim: 'none' },
      phraseStyle: 'marker',
    });
    const activeStroke = events.find((e) => e[0] === 'strokeText' && e[1] === 'ভালোবাসা');
    const activeFill = foregroundFills(events).find((e) => e[1] === 'ভালোবাসা');
    assert.equal(activeStroke, undefined);
    assert.equal(activeFill?.[2], '#0b0b10');
  }

  // Spot-check stack: first row 0.65 size, last row 1.35 size and pink-red when active
  {
    const { ctx, events } = createPhraseMockCtx();
    const lastActive = words.map((w, i) => ({
      ...w,
      progress: i === 2 ? 0.5 : 1,
      active: i === 2,
      activePhraseIndex: 2,
    }));
    drawCaptions(ctx, lastActive, {
      width: 720,
      height: 1280,
      look: { anim: 'none' },
      phraseStyle: 'stack',
    });
    const fills = foregroundFills(events);
    assert.equal(fills.length, 3);
    const firstPx = Number(/(\d+(?:\.\d+)?)px/.exec(fills[0][6])?.[1] ?? 0);
    const lastPx = Number(/(\d+(?:\.\d+)?)px/.exec(fills[2][6])?.[1] ?? 0);
    assert.ok(firstPx > 0 && Math.abs(lastPx / firstPx - 1.35 / 0.65) < 0.03);
    assert.equal(fills[2][2], '#f43f5e');
    assert.ok(fills[2][5] > fills[0][5], 'last stacked word sits below first row');
  }

  // Spot-check box_pop pill edges never touch or overlap adjacent word
  {
    const { ctx, events } = createPhraseMockCtx({ charRatio: 0.5 });
    const shortWords = [
      { text: 'One', wordIndex: 0, progress: 0.5, active: true, activePhraseIndex: 0, phraseProgress: 0.15 },
      { text: 'Two', wordIndex: 1, progress: 0, active: false, activePhraseIndex: 0, phraseProgress: 0.15 },
    ];
    drawCaptions(ctx, shortWords, {
      width: 720,
      height: 1280,
      look: { anim: 'none' },
      phraseStyle: 'box_pop',
    });
    const fills = foregroundFills(events);
    assert.equal(fills.length, 2);
    const fontPx = Number(/(\d+(?:\.\d+)?)px/.exec(fills[0][6])?.[1] ?? 0);
    const padX = fontPx * 0.18;
    const word0W = 'One'.length * fontPx * 0.5;
    const word1W = 'Two'.length * fontPx * 0.5;
    const maxScale = 1.08;
    const pillRightEdge = fills[0][4] + (word0W * 0.5 + padX) * maxScale;
    const nextWordLeftEdge = fills[1][4] - word1W * 0.5;
    assert.ok(
      pillRightEdge < nextWordLeftEdge,
      `box_pop pill right (${pillRightEdge}) must stay clear of next word (${nextWordLeftEdge})`
    );
  }
});

test('per-style default fonts apply for Bangla, English, and Hindi and yield to custom Font choice', () => {
  const defaultPreset = getCaptionDrawOptions(720, 1280, makeSpecWithWords([], 'box_pop'));
  assert.equal(defaultPreset.phraseStyle, 'box_pop');

  // Default fonts per style & language
  assert.equal(PHRASE_STYLE_DEFAULT_FONTS.box_pop.bn, 'baloo-da-2');
  assert.equal(PHRASE_STYLE_DEFAULT_FONTS.yellow_word.bn, 'hind-siliguri');
  assert.equal(PHRASE_STYLE_DEFAULT_FONTS.build_up.bn, 'atma');
  assert.equal(PHRASE_STYLE_DEFAULT_FONTS.box_pop.en, 'anton');
  assert.equal(PHRASE_STYLE_DEFAULT_FONTS.yellow_word.en, 'poppins');
  assert.equal(PHRASE_STYLE_DEFAULT_FONTS.stack.en, 'bebas-neue');
  assert.equal(PHRASE_STYLE_DEFAULT_FONTS.box_pop.hi, 'baloo-2');
  assert.equal(PHRASE_STYLE_DEFAULT_FONTS.yellow_word.hi, 'hind');

  // Explicit Font choice overrides style default
  const bnDefault = resolveFontConfig(
    { fontFamily: 'sans-serif', fontWeight: 800, baseHeightRatio: 0.075, maxWidthRatio: 0.86, yRatio: 0.7, strokeWidthRatio: 0.14, fillColor: '#ffffff', strokeColor: '#0b0b10', popWindow: 0.3, popStartScale: 0.85 },
    undefined,
    'সুন্দর দিন',
    'bn',
    'box_pop'
  );
  assert.ok(bnDefault.fontFamily.includes('JX Baloo Da 2'));

  const customOverride = resolveFontConfig(
    { fontFamily: 'sans-serif', fontWeight: 800, baseHeightRatio: 0.075, maxWidthRatio: 0.86, yRatio: 0.7, strokeWidthRatio: 0.14, fillColor: '#ffffff', strokeColor: '#0b0b10', popWindow: 0.3, popStartScale: 0.85 },
    { font: 'modern' },
    'সুন্দর দিন',
    'bn',
    'box_pop'
  );
  assert.ok(customOverride.fontFamily.includes('Montserrat'));
  assert.equal(customOverride.fontFamily.includes('JX Baloo Da 2'), false);

  // collectRequiredCaptionFontLoads collects per-word + global default fonts for preview/export
  const loads = collectRequiredCaptionFontLoads(
    {
      phraseStyle: 'box_pop',
      words: [
        { text: 'Hello', phraseStyle: 'stack' },
        { text: 'দিন' },
      ],
    },
    'en'
  );
  const loadedIds = new Set(loads.map((l) => l.fontId));
  assert.equal(loadedIds.has('bebas-neue'), true);
  assert.equal(loadedIds.has('baloo-da-2'), true);
});

test('typing style uses grapheme clusters without splitting Bangla or Hindi conjuncts', () => {
  for (const sample of ['প্রিয়', 'नमस्ते']) {
    const { ctx, events } = createPhraseMockCtx();
    drawCaptions(
      ctx,
      [{ text: sample, wordIndex: 0, progress: 0.45, active: true, activePhraseIndex: 0, phraseProgress: 0.45 }],
      { width: 720, height: 1280, look: { anim: 'none' }, phraseStyle: 'typing' }
    );
    assert.equal(events.some((e) => e[0] === 'clip'), true);
    const fill = foregroundFills(events)[0];
    assert.equal(fill?.[1], sample);
  }
});

test('emoji_pop matches English, Bangla, and Hindi keywords and draws nothing when unmatched', () => {
  assert.ok(matchPhraseEmoji([{ text: 'hot' }, { text: 'fire!' }], 1));
  assert.ok(matchPhraseEmoji([{ text: 'আমার' }, { text: 'ভালোবাসা!' }], 1));
  assert.ok(matchPhraseEmoji([{ text: 'অনেক' }, { text: 'টাকা।' }], 1));
  assert.ok(matchPhraseEmoji([{ text: 'मेरा' }, { text: 'दिल' }], 1));
  assert.ok(matchPhraseEmoji([{ text: 'बहुत' }, { text: 'पैसा!' }], 1));
  assert.equal(matchPhraseEmoji([{ text: 'ordinary' }, { text: 'words' }], 0), null);

  const matched = createPhraseMockCtx();
  drawCaptions(
    matched.ctx,
    [{ text: 'Pure', wordIndex: 0, progress: 0.5, active: false, activePhraseIndex: 1, phraseProgress: 0.5 }, { text: 'fire', wordIndex: 1, progress: 0.5, active: true, activePhraseIndex: 1, phraseProgress: 0.5 }],
    { width: 720, height: 1280, look: { anim: 'none' }, phraseStyle: 'emoji_pop' }
  );
  // 2 caption words + 1 emoji above = 3 foreground fillText calls
  assert.equal(foregroundFills(matched.events).length, 3);

  const unmatched = createPhraseMockCtx();
  drawCaptions(
    unmatched.ctx,
    [{ text: 'Just', wordIndex: 0, progress: 0.5, active: false, activePhraseIndex: 1, phraseProgress: 0.5 }, { text: 'talking', wordIndex: 1, progress: 0.5, active: true, activePhraseIndex: 1, phraseProgress: 0.5 }],
    { width: 720, height: 1280, look: { anim: 'none' }, phraseStyle: 'emoji_pop' }
  );
  assert.equal(foregroundFills(unmatched.events).length, 2);
});

test('row layout coordinates do not jump when active word changes and scales', () => {
  const ctxHolder = createPhraseMockCtx();
  const baseWords = [
    { text: 'One', wordIndex: 0, progress: 0.2, active: true, activePhraseIndex: 0, phraseProgress: 0.2 },
    { text: 'Two', wordIndex: 1, progress: 0, active: false, activePhraseIndex: 0, phraseProgress: 0.2 },
    { text: 'Three', wordIndex: 2, progress: 0, active: false, activePhraseIndex: 0, phraseProgress: 0.2 },
  ];
  drawCaptions(ctxHolder.ctx, baseWords, {
    width: 720,
    height: 1280,
    look: { anim: 'none' },
    phraseStyle: 'yellow_word',
  });
  const firstFramePos = foregroundFills(ctxHolder.events).map((e) => ({
    text: e[1],
    x: e[4],
    y: e[5],
  }));

  ctxHolder.events.length = 0;
  const secondWords = [
    { text: 'One', wordIndex: 0, progress: 1, active: false, activePhraseIndex: 1, phraseProgress: 0.55 },
    { text: 'Two', wordIndex: 1, progress: 0.4, active: true, activePhraseIndex: 1, phraseProgress: 0.55 },
    { text: 'Three', wordIndex: 2, progress: 0, active: false, activePhraseIndex: 1, phraseProgress: 0.55 },
  ];
  drawCaptions(ctxHolder.ctx, secondWords, {
    width: 720,
    height: 1280,
    look: { anim: 'none' },
    phraseStyle: 'yellow_word',
  });
  const secondFramePos = foregroundFills(ctxHolder.events).map((e) => ({
    text: e[1],
    x: e[4],
    y: e[5],
  }));

  assert.deepEqual(firstFramePos, secondFramePos);
});

test('preview and export produce identical Bangla phrase caption draw events across all 21 styles', () => {
  const reg = createRegistry();
  registerCoreModules(reg);
  const banglaWords = [
    { t0: 0, t1: 0.4, text: 'আমার', brk: true },
    { t0: 0.4, t1: 0.85, text: 'ভালোবাসা' },
    { t0: 0.85, t1: 1.3, text: 'সবসময়' },
  ];

  for (const styleId of CAPTION_PHRASE_STYLE_IDS) {
    const spec = makeSpecWithWords(banglaWords, styleId);
    const frame = evaluateFrame(spec, reg, 0.55);
    const captionWords = frame.caption ?? [];
    assert.ok(captionWords.length >= 1, `Bangla captions active for ${styleId}`);

    const previewOpts = getCaptionDrawOptions(720, 1280, spec, false, 'bn');
    const exportOpts = getCaptionDrawOptions(720, 1280, spec, false, 'bn');

    const previewCtx = createPhraseMockCtx();
    drawCaptions(previewCtx.ctx, captionWords, previewOpts);

    const exportCtx = createPhraseMockCtx();
    drawCaptions(exportCtx.ctx, captionWords, exportOpts);

    assert.deepEqual(previewCtx.events, exportCtx.events, `preview vs export parity for ${styleId}`);
    assert.ok(foregroundFills(exportCtx.events).length > 0, `drew Bangla text for ${styleId}`);
  }
});

test('computeCaptionBoundsForSpec wraps all drawn words, emojis, padding, and 2-row zoom=1.5 phrases across all 21 styles in EN/BN/HI', () => {
  const stageW = 360;
  const stageH = 640;

  const samples = [
    {
      lang: 'en',
      words: [
        { t0: 0, t1: 0.4, text: 'Pure', brk: true },
        { t0: 0.4, t1: 0.8, text: 'fire' },
        { t0: 0.8, t1: 1.2, text: 'makes' },
        { t0: 1.2, t1: 1.6, text: 'magic' },
      ],
    },
    {
      lang: 'bn',
      words: [
        { t0: 0, t1: 0.4, text: 'আমার', brk: true },
        { t0: 0.4, t1: 0.8, text: 'ভালোবাসা' },
        { t0: 0.8, t1: 1.2, text: 'সবসময়' },
        { t0: 1.2, t1: 1.6, text: 'সুন্দর' },
      ],
    },
    {
      lang: 'hi',
      words: [
        { t0: 0, t1: 0.4, text: 'मेरा', brk: true },
        { t0: 0.4, t1: 0.8, text: 'दिल' },
        { t0: 0.8, t1: 1.2, text: 'बहुत' },
        { t0: 1.2, t1: 1.6, text: 'खुश' },
      ],
    },
  ];

  const charRatio = 0.55;
  for (const sample of samples) {
    for (const styleId of CAPTION_PHRASE_STYLE_IDS) {
      const spec = makeSpecWithWords(sample.words, styleId);
      spec.captions.look = {
        dx: 0.04,
        dy: -0.06,
        zoom: 1.5,
        rotate: 12,
        anim: 'none',
        box: 'dark',
      };

      const { ctx, events } = createPhraseMockCtx({ charRatio });
      const timeSec = 0.95; // 3rd word active so build_up / typing / stack / emoji_pop all show multiple elements
      const evaluated = evaluateCaptionsAt(spec, timeSec);
      assert.ok(evaluated && evaluated.length >= 1);

      const opts = getCaptionDrawOptions(stageW, stageH, spec, false, sample.lang);
      drawCaptions(ctx, evaluated, opts);
      const bounds = computeCaptionBoundsForSpec({
        ctx,
        spec,
        timeSec,
        width: stageW,
        height: stageH,
        language: sample.lang,
        paddingPx: 8,
      });

      assert.ok(bounds, `bounds missing for ${sample.lang}/${styleId}`);
      assert.equal(bounds.isPhrase, true);
      assert.equal(bounds.phraseStyle, styleId);
      assert.equal(bounds.zoom, 1.5);

      const cos = Math.cos(-bounds.rotationRad);
      const sin = Math.sin(-bounds.rotationRad);
      const fills = foregroundFills(events);
      assert.ok(fills.length > 0, `no fills drawn for ${sample.lang}/${styleId}`);

      for (const f of fills) {
        const text = f[1];
        const pxMatch = /(\d+(?:\.\d+)?)px/.exec(f[6]);
        const fontPx = pxMatch ? Number(pxMatch[1]) : 16;
        // Note: mock ctx accumulates tx/ty before rotation, wait - mock ctx tracks translate*scale without rotate,
        // so let's also verify unrotated rotated case cleanly below and verify anchor/size directly here.
        assert.ok(fontPx > 0);
        assert.ok(text.length > 0);
      }

      // Unrotated check maps stage tx/ty directly into bounds rectangle
      const unrotSpec = structuredClone(spec);
      unrotSpec.captions.look = { ...spec.captions.look, rotate: 0 };
      const uCtx = createPhraseMockCtx({ charRatio });
      drawCaptions(
        uCtx.ctx,
        evaluated,
        getCaptionDrawOptions(stageW, stageH, unrotSpec, false, sample.lang)
      );
      const uBounds = computeCaptionBoundsForSpec({
        ctx: uCtx.ctx,
        spec: unrotSpec,
        timeSec,
        width: stageW,
        height: stageH,
        language: sample.lang,
        paddingPx: 8,
      });
      assert.ok(uBounds);
      assert.equal(uBounds.width, bounds.width);
      assert.equal(uBounds.height, bounds.height);

      const left = uBounds.cx - uBounds.width * 0.5;
      const right = uBounds.cx + uBounds.width * 0.5;
      const top = uBounds.cy - uBounds.height * 0.5;
      const bottom = uBounds.cy + uBounds.height * 0.5;

      for (const f of foregroundFills(uCtx.events)) {
        const text = f[1];
        const cxDrawn = f[4];
        const cyDrawn = f[5];
        const pxMatch = /(\d+(?:\.\d+)?)px/.exec(f[6]);
        const fontPx = pxMatch ? Number(pxMatch[1]) : 16;
        const drawnHalfW = (text.length * fontPx * charRatio * 0.5) * uBounds.zoom;
        const drawnHalfH = (fontPx * 0.5) * uBounds.zoom;
        assert.ok(
          cxDrawn - drawnHalfW >= left + 7.5 && cxDrawn + drawnHalfW <= right - 7.5,
          `${sample.lang}/${styleId} horizontal bounds (${left}..${right}) must wrap "${text}" (${cxDrawn - drawnHalfW}..${cxDrawn + drawnHalfW}) with >=8px pad`
        );
        assert.ok(
          cyDrawn - drawnHalfH >= top + 7.0 && cyDrawn + drawnHalfH <= bottom - 7.0,
          `${sample.lang}/${styleId} vertical bounds (${top}..${bottom}) must wrap "${text}" (${cyDrawn - drawnHalfH}..${cyDrawn + drawnHalfH}) with pad`
        );
      }
      void cos;
      void sin;
    }
  }
});

test('computeCaptionBoundsForSpec is stable across phrase progress, honors per-word override, ignores anim offsets, and preserves legacy mode', () => {
  const { ctx } = createPhraseMockCtx();
  const words = [
    { t0: 0, t1: 0.4, text: 'Go', brk: true },
    { t0: 0.4, t1: 0.8, text: 'do' },
    { t0: 0.8, t1: 1.2, text: 'it' },
    { t0: 1.2, t1: 1.6, text: 'now' },
  ];

  // Stable across phrase time slices for multi-word styles and ignores anim/animOut offsets
  for (const styleId of ['build_up', 'typing', 'box_pop', 'yellow_word', 'stack', 'black_bar']) {
    const spec = makeSpecWithWords(words, styleId);
    spec.captions.look = { anim: 'slide_up', animOut: 'fade', zoom: 1.2 };
    const noAnimSpec = makeSpecWithWords(words, styleId);
    noAnimSpec.captions.look = { anim: 'none', zoom: 1.2 };

    assert.equal(evaluateCaptionsAt(spec, 0.05)?.[0]?.phraseIndex, 0);
    assert.equal(evaluateCaptionsAt(spec, 0.9)?.[0]?.phraseIndex, 0);
    assert.equal(evaluateCaptionsAt(spec, 1.5)?.[0]?.phraseIndex, 0);

    const bStart = computeCaptionBoundsForSpec({
      ctx,
      spec,
      timeSec: 0.05,
      width: 360,
      height: 640,
      language: 'en',
      paddingPx: 8,
    });
    const bMid = computeCaptionBoundsForSpec({
      ctx,
      spec,
      timeSec: 0.9,
      width: 360,
      height: 640,
      language: 'en',
      paddingPx: 8,
    });
    const bEnd = computeCaptionBoundsForSpec({
      ctx,
      spec,
      timeSec: 1.5,
      width: 360,
      height: 640,
      language: 'en',
      paddingPx: 8,
    });
    const bNoAnim = computeCaptionBoundsForSpec({
      ctx,
      spec: noAnimSpec,
      timeSec: 0.9,
      width: 360,
      height: 640,
      language: 'en',
      paddingPx: 8,
    });

    assert.ok(bStart && bMid && bEnd && bNoAnim);
    assert.deepEqual(bStart, bMid, `${styleId} bounds must stay identical from word 1 -> word 3`);
    assert.deepEqual(bMid, bEnd, `${styleId} bounds must stay identical from word 3 -> word 4`);
    assert.deepEqual(bMid, bNoAnim, `${styleId} bounds must ignore entry/exit animation offsets`);
  }

  // Per-word phraseStyle override when global is set or omitted
  const overrideSpec = makeSpecWithWords(
    [
      { t0: 0, t1: 0.4, text: 'One', brk: true },
      { t0: 0.4, t1: 0.8, text: 'two' },
      { t0: 1.0, t1: 1.4, text: 'Special', brk: true, phraseStyle: 'stack' },
      { t0: 1.4, t1: 1.8, text: 'punch', phraseStyle: 'stack' },
    ],
    'yellow_word'
  );
  const firstPhrase = computeCaptionBoundsForSpec({
    ctx,
    spec: overrideSpec,
    timeSec: 0.88, // short <=1s gap after phrase 1 -> phrase 1 stays active
    width: 360,
    height: 640,
    language: 'en',
  });
  const secondPhrase = computeCaptionBoundsForSpec({
    ctx,
    spec: overrideSpec,
    timeSec: 1.2,
    width: 360,
    height: 640,
    language: 'en',
  });
  assert.equal(firstPhrase?.phraseStyle, 'yellow_word');
  assert.equal(secondPhrase?.phraseStyle, 'stack');

  // Legacy (None) mode keeps single-word computeCaptionLayout behavior unchanged
  const legacySpec = makeSpecWithWords(words);
  legacySpec.captions.look = { zoom: 1.25, rotate: 15, dx: 0.05, dy: -0.05 };
  const legacyBounds = computeCaptionBoundsForSpec({
    ctx,
    spec: legacySpec,
    timeSec: 0.2,
    width: 360,
    height: 640,
    language: 'en',
  });
  const legacyLayout = computeCaptionLayout(
    (fontCss, text) => {
      ctx.font = fontCss;
      return ctx.measureText(text);
    },
    'Go',
    360,
    640,
    legacySpec.captions.stylePreset,
    legacySpec.captions.look,
    'en'
  );
  assert.ok(legacyBounds);
  assert.equal(legacyBounds.isPhrase, false);
  assert.equal(legacyBounds.cx, legacyLayout.cx);
  assert.equal(legacyBounds.cy, legacyLayout.cy);
  assert.equal(legacyBounds.width, legacyLayout.boxW * legacyLayout.zoom);
  assert.equal(legacyBounds.height, legacyLayout.boxH * legacyLayout.zoom);
});

test('phrase_style resets the six look keys, saves lookBeforeStyle, preserves transforms, and restores exact values on None', () => {
  const reg = createRegistry();
  registerCoreModules(reg);

  const words = [
    { t0: 0, t1: 0.4, text: 'Hello', brk: true },
    { t0: 0.4, t1: 0.8, text: 'world' },
  ];
  const initialLook = {
    font: 'anton',
    anim: 'rise',
    animOut: 'fade',
    animSpeed: 1.5,
    outline: 'thick',
    box: 'dark',
    dx: 0.12,
    dy: -0.08,
    zoom: 1.25,
    rotate: 15,
  };
  const startCaptions = {
    mode: 'words',
    words,
    look: initialLook,
  };

  // 1. Applying first style saves the six keys, resets them, keeps dx/dy/zoom/rotate
  const r1 = applyCaptionOps(
    startCaptions,
    [{ op: 'phrase_style', phraseStyle: 'box_pop', applyToAll: true }],
    { durationSec: 5 }
  );
  assert.equal(r1.ok, true);
  assert.equal(r1.captions.phraseStyle, 'box_pop');
  assert.deepEqual(r1.captions.look, {
    dx: 0.12,
    dy: -0.08,
    zoom: 1.25,
    rotate: 15,
  });
  assert.deepEqual(r1.captions.lookBeforeStyle, {
    font: 'anton',
    anim: 'rise',
    animOut: 'fade',
    animSpeed: 1.5,
    outline: 'thick',
    box: 'dark',
  });

  // 2. Customizing font/anim/outline while style is active works on top and does NOT overwrite lookBeforeStyle
  const rCustom = applyCaptionOps(
    r1.captions,
    [{ op: 'set_look', patch: { font: 'poppins', anim: 'fade', outline: 'thin', box: 'yellow' } }],
    { durationSec: 5 }
  );
  assert.equal(rCustom.ok, true);
  assert.equal(rCustom.captions.look?.font, 'poppins');
  assert.equal(rCustom.captions.look?.anim, 'fade');
  assert.equal(rCustom.captions.look?.outline, 'thin');
  assert.equal(rCustom.captions.look?.box, 'yellow');
  assert.deepEqual(rCustom.captions.lookBeforeStyle, r1.captions.lookBeforeStyle);

  // 3. Switching to another style resets the six keys again and does NOT overwrite lookBeforeStyle
  const r2 = applyCaptionOps(
    rCustom.captions,
    [{ op: 'phrase_style', phraseStyle: 'yellow_word', applyToAll: true }],
    { durationSec: 5 }
  );
  assert.equal(r2.ok, true);
  assert.equal(r2.captions.phraseStyle, 'yellow_word');
  assert.deepEqual(r2.captions.look, {
    dx: 0.12,
    dy: -0.08,
    zoom: 1.25,
    rotate: 15,
  });
  assert.deepEqual(r2.captions.lookBeforeStyle, {
    font: 'anton',
    anim: 'rise',
    animOut: 'fade',
    animSpeed: 1.5,
    outline: 'thick',
    box: 'dark',
  });

  // Move caption while style is active — transform updates must be preserved on None
  const rMoved = applyCaptionOps(
    r2.captions,
    [{ op: 'set_look', patch: { dx: -0.05, zoom: 1.4, font: 'lobster' } }],
    { durationSec: 5 }
  );
  assert.equal(rMoved.ok, true);

  // 4. Choosing None restores saved six keys exactly (dropping edits made during style), keeps new transforms, clears lookBeforeStyle
  const rNone = applyCaptionOps(
    rMoved.captions,
    [{ op: 'phrase_style', phraseStyle: 'none', applyToAll: true }],
    { durationSec: 5 }
  );
  assert.equal(rNone.ok, true);
  assert.equal(rNone.captions.phraseStyle, undefined);
  assert.equal(rNone.captions.lookBeforeStyle, undefined);
  assert.deepEqual(rNone.captions.look, {
    font: 'anton',
    anim: 'rise',
    animOut: 'fade',
    animSpeed: 1.5,
    outline: 'thick',
    box: 'dark',
    dx: -0.05,
    dy: -0.08,
    zoom: 1.4,
    rotate: 15,
  });

  // 5. Starting from "not set" (no custom keys), editing while style is on, then switching to None restores "not set"
  const rEmptyStart = applyCaptionOps(
    { mode: 'words', words, look: { zoom: 1.1 } },
    [{ op: 'phrase_style', phraseStyle: 'blue_word', applyToAll: true }],
    { durationSec: 5 }
  );
  assert.equal(rEmptyStart.ok, true);
  assert.deepEqual(rEmptyStart.captions.lookBeforeStyle, {});
  assert.deepEqual(rEmptyStart.captions.look, { zoom: 1.1 });

  const rEmptyEdited = applyCaptionOps(
    rEmptyStart.captions,
    [{ op: 'set_look', patch: { font: 'archivo-black', outline: 'thick', anim: 'bounce' } }],
    { durationSec: 5 }
  );
  assert.equal(rEmptyEdited.ok, true);
  assert.deepEqual(rEmptyEdited.captions.lookBeforeStyle, {});

  const rEmptyNone = applyCaptionOps(
    rEmptyEdited.captions,
    [{ op: 'phrase_style', phraseStyle: null, applyToAll: true }],
    { durationSec: 5 }
  );
  assert.equal(rEmptyNone.ok, true);
  assert.equal(rEmptyNone.captions.phraseStyle, undefined);
  assert.equal(rEmptyNone.captions.lookBeforeStyle, undefined);
  assert.deepEqual(rEmptyNone.captions.look, { zoom: 1.1 });

  // 6. Calling None when already None with no lookBeforeStyle does not wipe existing look
  const rNoopNone = applyCaptionOps(
    startCaptions,
    [{ op: 'phrase_style', phraseStyle: 'none', applyToAll: true }],
    { durationSec: 5 }
  );
  assert.equal(rNoopNone.ok, true);
  assert.equal(rNoopNone.redundantCount, 1);
  assert.deepEqual(rNoopNone.captions.look, initialLook);
  assert.equal(rNoopNone.captions.lookBeforeStyle, undefined);

  // 7. Re-tapping the same active style after customizing font resets it (not flagged redundant)
  const rRetap = applyCaptionOps(
    rCustom.captions,
    [{ op: 'phrase_style', phraseStyle: 'box_pop', applyToAll: true }],
    { durationSec: 5 }
  );
  assert.equal(rRetap.ok, true);
  assert.equal(rRetap.redundantCount, 0);
  assert.deepEqual(rRetap.captions.look, {
    dx: 0.12,
    dy: -0.08,
    zoom: 1.25,
    rotate: 15,
  });
  assert.deepEqual(rRetap.captions.lookBeforeStyle, r1.captions.lookBeforeStyle);

  // 8. Validation, save/reload JSON roundtrip, AI edit preservation, retime, and noop detection
  const specWithSaved = structuredClone(SAMPLE_ORBIT_CUBE);
  specWithSaved.captions = r1.captions;
  const roundtripped = JSON.parse(JSON.stringify(specWithSaved));
  const validated = validateSpec(roundtripped, reg);
  assert.equal(validated.ok, true);
  assert.deepEqual(validated.spec?.captions.lookBeforeStyle, r1.captions.lookBeforeStyle);
  assert.equal(validated.spec?.captions.phraseStyle, 'box_pop');

  // Legacy spec without lookBeforeStyle validates with zero lookBeforeStyle field added
  const legacySpec = structuredClone(SAMPLE_ORBIT_CUBE);
  legacySpec.captions = { mode: 'words', words, look: { font: 'anton' } };
  const validatedLegacy = validateSpec(legacySpec, reg);
  assert.equal(validatedLegacy.ok, true);
  assert.equal('lookBeforeStyle' in (validatedLegacy.spec?.captions ?? {}), false);

  // Empty lookBeforeStyle {} survives validation & noop check
  const emptySavedSpec = structuredClone(SAMPLE_ORBIT_CUBE);
  emptySavedSpec.captions = rEmptyStart.captions;
  const validatedEmpty = validateSpec(emptySavedSpec, reg);
  assert.equal(validatedEmpty.ok, true);
  assert.deepEqual(validatedEmpty.spec?.captions.lookBeforeStyle, {});
  assert.equal(
    isNoopChange({ spec: legacySpec }, { spec: emptySavedSpec }),
    false
  );
  const specWithoutSaved = structuredClone(emptySavedSpec);
  delete specWithoutSaved.captions.lookBeforeStyle;
  assert.equal(
    isNoopChange({ spec: emptySavedSpec }, { spec: specWithoutSaved }),
    false
  );

  // preserveManualSettingsAfterAiEdit preserves lookBeforeStyle (including empty {})
  const aiNext = structuredClone(SAMPLE_ORBIT_CUBE);
  aiNext.captions = { mode: 'words', words };
  const preserved = preserveManualSettingsAfterAiEdit(specWithSaved, aiNext);
  assert.deepEqual(preserved.captions.lookBeforeStyle, r1.captions.lookBeforeStyle);
  assert.equal(preserved.captions.phraseStyle, 'box_pop');
  const preservedEmpty = preserveManualSettingsAfterAiEdit(emptySavedSpec, aiNext);
  assert.deepEqual(preservedEmpty.captions.lookBeforeStyle, {});

  // retimeSpec preserves lookBeforeStyle
  const retimed = retimeSpec(
    specWithSaved,
    {
      words: specWithSaved.captions.words,
      beatSpans: [{ id: specWithSaved.scenes[0].beatId ?? 'b1', t0: 0, t1: 2 }],
    },
    { assetId: 'v1', mime: 'audio/mp3', bytes: 1000, audioDurationSec: 4, offsetSec: 0.2 }
  );
  assert.deepEqual(retimed.spec.captions.lookBeforeStyle, r1.captions.lookBeforeStyle);
});

test('per-word phraseStyle (Apply to all off) leaves global look untouched, ignores all six keys in preview/export/bounds/font-loads, and restores on removal', () => {
  const words = [
    { t0: 0, t1: 0.5, text: 'Global', brk: true },
    { t0: 0.5, t1: 1.0, text: 'line' },
    { t0: 1.2, t1: 1.7, text: 'Styled', brk: true },
    { t0: 1.7, t1: 2.2, text: 'piece' },
  ];
  const globalLook = {
    font: 'lobster',
    anim: 'rise',
    animOut: 'fade',
    animSpeed: 1.6,
    outline: 'thick',
    box: 'dark',
    dx: 0.05,
    dy: -0.05,
    zoom: 1.2,
    rotate: 8,
  };
  const startCaptions = { mode: 'words', words, look: globalLook };

  // Apply yellow_word ONLY to words [2..4)
  const applied = applyCaptionOps(
    startCaptions,
    [
      {
        op: 'phrase_style',
        phraseStyle: 'yellow_word',
        applyToAll: false,
        wordStartIndex: 2,
        wordEndIndex: 4,
      },
    ],
    { durationSec: 5 }
  );
  assert.equal(applied.ok, true);
  assert.equal(applied.captions.phraseStyle, undefined);
  assert.equal(applied.captions.lookBeforeStyle, undefined);
  assert.deepEqual(applied.captions.look, globalLook);
  assert.equal(applied.captions.words?.[0]?.phraseStyle, undefined);
  assert.equal(applied.captions.words?.[2]?.phraseStyle, 'yellow_word');
  assert.equal(applied.captions.words?.[3]?.phraseStyle, 'yellow_word');

  const spec = structuredClone(SAMPLE_ORBIT_CUBE);
  spec.captions = applied.captions;

  // Unstyled word keeps global look (isWordPhraseStyle omitted)
  const unstyledEval = evaluateCaptionsAt(spec, 0.25);
  assert.ok(unstyledEval && unstyledEval.length === 1);
  assert.equal(unstyledEval[0].isWordPhraseStyle, undefined);

  // Styled phrase carries isWordPhraseStyle: true
  const styledEval = evaluateCaptionsAt(spec, 1.4);
  assert.ok(styledEval && styledEval.length === 2);
  assert.equal(styledEval[0].isWordPhraseStyle, true);

  // Render & bounds for styled phrase MUST match a spec with the 6 global look keys stripped
  const strippedSpec = structuredClone(spec);
  strippedSpec.captions.look = {
    dx: globalLook.dx,
    dy: globalLook.dy,
    zoom: globalLook.zoom,
    rotate: globalLook.rotate,
  };

  const withGlobalCtx = createPhraseMockCtx();
  const strippedCtx = createPhraseMockCtx();
  drawCaptions(
    withGlobalCtx.ctx,
    styledEval,
    getCaptionDrawOptions(720, 1280, spec, false, 'en')
  );
  drawCaptions(
    strippedCtx.ctx,
    styledEval,
    getCaptionDrawOptions(720, 1280, strippedSpec, false, 'en')
  );
  assert.deepEqual(withGlobalCtx.events, strippedCtx.events);

  // Export uses exact same options
  const exportCtx = createPhraseMockCtx();
  drawCaptions(
    exportCtx.ctx,
    styledEval,
    getCaptionDrawOptions(720, 1280, spec, false, 'en')
  );
  assert.deepEqual(withGlobalCtx.events, exportCtx.events);

  // Font used for styled phrase is yellow_word's default (Poppins), NOT global Lobster
  const styledFills = foregroundFills(withGlobalCtx.events);
  assert.ok(styledFills.some((f) => f[6].includes('JX Poppins')));
  assert.equal(styledFills.some((f) => f[6].includes('JX Lobster')), false);

  // Bounds match strippedSpec identically
  const bGlobal = computeCaptionBoundsForSpec({
    ctx: createPhraseMockCtx().ctx,
    spec,
    timeSec: 1.4,
    width: 360,
    height: 640,
    language: 'en',
  });
  const bStripped = computeCaptionBoundsForSpec({
    ctx: createPhraseMockCtx().ctx,
    spec: strippedSpec,
    timeSec: 1.4,
    width: 360,
    height: 640,
    language: 'en',
  });
  assert.deepEqual(bGlobal, bStripped);

  // collectRequiredCaptionFontLoads collects BOTH Lobster (for unstyled words) and Poppins (for yellow_word words)
  const loads = collectRequiredCaptionFontLoads(spec.captions, 'en');
  const fontIds = new Set(loads.map((l) => l.fontId));
  assert.equal(fontIds.has('lobster'), true);
  assert.equal(fontIds.has('poppins'), true);

  // Removing per-word style restores global look on those words again
  const removed = applyCaptionOps(
    applied.captions,
    [
      {
        op: 'phrase_style',
        phraseStyle: null,
        applyToAll: false,
        wordStartIndex: 2,
        wordEndIndex: 4,
      },
    ],
    { durationSec: 5 }
  );
  assert.equal(removed.ok, true);
  assert.deepEqual(removed.captions.look, globalLook);
  const afterRemoveSpec = structuredClone(spec);
  afterRemoveSpec.captions = removed.captions;
  const restoredEval = evaluateCaptionsAt(afterRemoveSpec, 1.4);
  assert.ok(restoredEval && restoredEval.length === 1);
  assert.equal(restoredEval[0].isWordPhraseStyle, undefined);
  const restoredCtx = createPhraseMockCtx();
  drawCaptions(
    restoredCtx.ctx,
    restoredEval,
    getCaptionDrawOptions(720, 1280, afterRemoveSpec, false, 'en')
  );
  assert.ok(foregroundFills(restoredCtx.events).some((f) => f[6].includes('JX Lobster')));
});

test('10 new caption styles have exact labels, default fonts, and editorial_mix dual fonts', () => {
  const expected = {
    karaoke_fill: { label: 'Karaoke Fill', bn: 'hind-siliguri', en: 'poppins', hi: 'hind' },
    power_words: { label: 'Power Words', bn: 'baloo-da-2', en: 'archivo-black', hi: 'teko' },
    neon_glow: { label: 'Neon Glow', bn: 'mina', en: 'bebas-neue', hi: 'teko' },
    gradient_pop: { label: 'Gradient Pop', bn: 'alkatra', en: 'luckiest-guy', hi: 'baloo-2' },
    impact_slam: { label: 'Impact Slam', bn: 'baloo-da-2', en: 'bangers', hi: 'teko' },
    underline_swipe: { label: 'Underline Swipe', bn: 'hind-siliguri', en: 'poppins', hi: 'hind' },
    chat_bubble: { label: 'Chat Bubble', bn: 'mina', en: 'poppins', hi: 'hind' },
    pop_3d: { label: '3D Pop', bn: 'alkatra', en: 'luckiest-guy', hi: 'baloo-2' },
    size_focus: { label: 'Size Focus', bn: 'noto-serif-bengali', en: 'anton', hi: 'rozha-one' },
    editorial_mix: { label: 'Editorial Mix', bn: 'hind-siliguri', en: 'poppins', hi: 'hind' },
  };

  for (const [id, meta] of Object.entries(expected)) {
    assert.equal(isValidCaptionPhraseStyleId(id), true);
    assert.equal(CAPTION_PHRASE_STYLE_LABELS[id], meta.label);
    assert.deepEqual(PHRASE_STYLE_DEFAULT_FONTS[id], {
      bn: meta.bn,
      en: meta.en,
      hi: meta.hi,
    });
  }

  assert.deepEqual(PHRASE_STYLE_SECONDARY_FONTS.editorial_mix, {
    bn: 'noto-serif-bengali',
    en: 'playfair-display',
    hi: 'rozha-one',
  });
  assert.equal(getPhraseStyleSecondaryFontId('editorial_mix', 'bn'), 'noto-serif-bengali');
  assert.equal(getPhraseStyleSecondaryFontId('editorial_mix', 'en'), 'playfair-display');
  assert.equal(getPhraseStyleSecondaryFontId('editorial_mix', 'hi'), 'rozha-one');
  assert.equal(getPhraseStyleSecondaryFontId('karaoke_fill', 'en'), undefined);

  for (const [lang, primary, secondary] of [
    ['bn', 'hind-siliguri', 'noto-serif-bengali'],
    ['en', 'poppins', 'playfair-display'],
    ['hi', 'hind', 'rozha-one'],
  ]) {
    const captions = {
      mode: 'words',
      phraseStyle: 'editorial_mix',
      words: [{ t0: 0, t1: 0.5, text: lang === 'bn' ? 'আজ' : lang === 'hi' ? 'आज' : 'Hello' }],
    };
    const loads = collectRequiredCaptionFontLoads(captions, lang);
    const ids = new Set(loads.map((l) => l.fontId));
    assert.equal(ids.has(primary), true, `editorial_mix/${lang} must load primary ${primary}`);
    assert.equal(ids.has(secondary), true, `editorial_mix/${lang} must load secondary ${secondary}`);

    const reqs = getCaptionFontRequests(
      undefined,
      lang === 'bn' ? 'আজ' : lang === 'hi' ? 'आज' : 'Hello',
      lang,
      'editorial_mix'
    );
    const joined = reqs.join(' | ');
    assert.ok(joined.length > 0 && reqs.length >= 2, `editorial_mix/${lang} must return >=2 font requests`);
  }
});

test('findImportantWordIndex picks numbers (Latin, Bangla, Hindi) first, otherwise longest grapheme word', () => {
  const mk = (arr) => arr.map((text, i) => ({ text, wordIndex: i, progress: 0 }));
  assert.equal(findImportantWordIndex(mk(['we', 'earned', '500', 'today'])), 2);
  assert.equal(findImportantWordIndex(mk(['আজকে', '৫০০', 'টাকা', 'পেলাম'])), 1);
  assert.equal(findImportantWordIndex(mk(['आज', 'हमें', '५००', 'मिले'])), 2);
  assert.equal(findImportantWordIndex(mk(['go', 'super', 'hi'])), 1);
  assert.equal(findImportantWordIndex(mk(['আমার', 'ভালোবাসা', 'দিন'])), 1);
  assert.equal(findImportantWordIndex([]), 0);
});

test('10 new caption styles visual behaviors: karaoke_fill, power_words, neon_glow, gradient_pop, impact_slam, underline_swipe, chat_bubble, pop_3d, size_focus, editorial_mix', () => {
  const bnWords = [
    { text: 'আমার', wordIndex: 0, progress: 1, active: false, activePhraseIndex: 1, phraseIndex: 0, phraseProgress: 0.5 },
    { text: 'বিদ্যালয়', wordIndex: 1, progress: 0.5, active: true, activePhraseIndex: 1, phraseIndex: 0, phraseProgress: 0.5 },
    { text: 'সুন্দর', wordIndex: 2, progress: 0, active: false, activePhraseIndex: 1, phraseIndex: 0, phraseProgress: 0.5 },
  ];

  // karaoke_fill clips width over the intact Bangla conjunct word (never splits letters)
  {
    const { ctx, events } = createPhraseMockCtx();
    drawCaptions(ctx, bnWords, { width: 720, height: 1280, look: { anim: 'none' }, phraseStyle: 'karaoke_fill' });
    assert.equal(events.some((e) => e[0] === 'clip'), true);
    const activeDraws = foregroundFills(events).filter((e) => e[1] === 'বিদ্যালয়');
    assert.ok(activeDraws.length >= 2, 'karaoke_fill draws base + clipped fill of intact word');
  }

  // power_words rotates yellow -> green -> red across phraseIndex
  {
    assert.deepEqual(POWER_WORD_COLORS, ['#fde047', '#4ade80', '#f43f5e']);
    const colorsSeen = new Set();
    for (let p = 0; p < 3; p++) {
      const { ctx, events } = createPhraseMockCtx();
      drawCaptions(
        ctx,
        bnWords.map((w) => ({ ...w, phraseIndex: p })),
        { width: 720, height: 1280, look: { anim: 'none' }, phraseStyle: 'power_words' }
      );
      for (const f of foregroundFills(events)) {
        if (POWER_WORD_COLORS.includes(f[2])) colorsSeen.add(f[2]);
      }
    }
    assert.equal(colorsSeen.size, 3);
  }

  // neon_glow uses layered cyan strokes with zero shadowBlur
  {
    const { ctx, events } = createPhraseMockCtx();
    drawCaptions(ctx, bnWords, { width: 720, height: 1280, look: { anim: 'none' }, phraseStyle: 'neon_glow' });
    assert.equal(events.some((e) => e[0] === 'set:shadowBlur'), false);
    const activeStrokes = events.filter((e) => e[0] === 'strokeText' && e[1] === 'বিদ্যালয়');
    assert.ok(activeStrokes.length >= 3, 'neon_glow draws layered strokes');
  }

  // gradient_pop uses a linear gradient fill on the spoken word
  {
    const { ctx, events } = createPhraseMockCtx();
    drawCaptions(ctx, bnWords, { width: 720, height: 1280, look: { anim: 'none' }, phraseStyle: 'gradient_pop' });
    const gradDraw = foregroundFills(events).find((e) => e[1] === 'বিদ্যালয়' && e[2]?.__gradient);
    assert.ok(gradDraw, 'gradient_pop uses linear gradient on active word');
    assert.ok(gradDraw[2].stops.length >= 2);
  }

  // impact_slam hides future words and slams active word from >1.4x down to 1x
  {
    const startCtx = createPhraseMockCtx();
    drawCaptions(
      startCtx.ctx,
      bnWords.map((w, i) => ({ ...w, progress: i === 1 ? 0 : w.progress })),
      { width: 720, height: 1280, look: { anim: 'none' }, phraseStyle: 'impact_slam' }
    );
    assert.equal(foregroundFills(startCtx.events).some((e) => e[1] === 'সুন্দর'), false, 'impact_slam hides future word');
    const maxScaleStart = Math.max(...startCtx.events.filter((e) => e[0] === 'scale').map((e) => e[1]));
    assert.ok(maxScaleStart >= 1.5, 'impact_slam starts slammed large');

    const endCtx = createPhraseMockCtx();
    drawCaptions(
      endCtx.ctx,
      bnWords.map((w, i) => ({ ...w, progress: i === 1 ? 1 : w.progress })),
      { width: 720, height: 1280, look: { anim: 'none' }, phraseStyle: 'impact_slam' }
    );
    const maxScaleEnd = Math.max(1, ...endCtx.events.filter((e) => e[0] === 'scale').map((e) => e[1]));
    assert.ok(maxScaleEnd <= 1.01, 'impact_slam settles at 1x');
  }

  // underline_swipe draws a yellow fill bar under the spoken word
  {
    const { ctx, events } = createPhraseMockCtx();
    drawCaptions(ctx, bnWords, { width: 720, height: 1280, look: { anim: 'none' }, phraseStyle: 'underline_swipe' });
    assert.equal(events.some((e) => e[0] === 'fill' && e[1] === '#fde047'), true);
  }

  // chat_bubble draws a white bubble with dark text and no text stroke outline
  {
    const { ctx, events } = createPhraseMockCtx();
    drawCaptions(ctx, bnWords, { width: 720, height: 1280, look: { anim: 'none' }, phraseStyle: 'chat_bubble' });
    assert.equal(events.some((e) => e[0] === 'fill' && e[1] === 'rgba(255,255,255,0.97)'), true);
    assert.equal(foregroundFills(events).every((e) => e[2] === '#0b0b10'), true);
    assert.equal(events.some((e) => e[0] === 'strokeText'), false);
  }

  // pop_3d draws 4 solid offset shadow layers behind the foreground word
  {
    const { ctx, events } = createPhraseMockCtx();
    drawCaptions(ctx, bnWords, { width: 720, height: 1280, look: { anim: 'none' }, phraseStyle: 'pop_3d' });
    const drawsOfActive = events.filter((e) => e[0] === 'fillText' && e[1] === 'বিদ্যালয়');
    assert.ok(drawsOfActive.length >= 5, 'pop_3d draws offset shadow layers + foreground');
  }

  // size_focus dims inactive words and keeps adjacent words from overlapping
  {
    const { ctx, events } = createPhraseMockCtx();
    drawCaptions(
      ctx,
      [
        { text: 'One', wordIndex: 0, progress: 1, active: false, activePhraseIndex: 1, phraseProgress: 0.5 },
        { text: 'Two', wordIndex: 1, progress: 0.5, active: true, activePhraseIndex: 1, phraseProgress: 0.5 },
        { text: 'Three', wordIndex: 2, progress: 0, active: false, activePhraseIndex: 1, phraseProgress: 0.5 },
      ],
      { width: 720, height: 1280, look: { anim: 'none' }, phraseStyle: 'size_focus' }
    );
    const draws = foregroundFills(events);
    assert.equal(draws.length, 3);
    assert.ok(draws[0][3] < 0.7 && draws[2][3] < 0.7, 'inactive words are dimmed');
    assert.equal(draws[1][3], 1, 'active word is full opacity');
    if (Math.abs(draws[0][5] - draws[1][5]) < 2) {
      const px0 = Number(/(\d+(?:\.\d+)?)px/.exec(draws[0][6])[1]);
      const px1 = Number(/(\d+(?:\.\d+)?)px/.exec(draws[1][6])[1]);
      const half0 = (draws[0][1].length * px0 * 0.55) / 2;
      const half1 = (draws[1][1].length * px1 * 0.55) / 2;
      assert.ok(draws[0][4] + half0 < draws[1][4] - half1, 'size_focus words must not overlap');
    }
  }

  // editorial_mix applies secondary font to the important word
  {
    const { ctx, events } = createPhraseMockCtx();
    drawCaptions(
      ctx,
      [
        { text: 'Simple', wordIndex: 0, progress: 1, active: false, activePhraseIndex: 0, phraseProgress: 0.5 },
        { text: 'Storytelling', wordIndex: 1, progress: 0.5, active: true, activePhraseIndex: 0, phraseProgress: 0.5 },
      ],
      {
        width: 720,
        height: 1280,
        look: { anim: 'none' },
        phraseStyle: 'editorial_mix',
        fontFamily: '"JX Poppins", sans-serif',
        fontWeight: 700,
        secondaryFontFamily: '"JX Playfair Display", serif',
        secondaryFontWeight: 700,
      }
    );
    const draws = foregroundFills(events);
    assert.ok(draws.some((e) => e[1] === 'Simple' && e[6].includes('JX Poppins')));
    assert.ok(draws.some((e) => e[1] === 'Storytelling' && e[6].includes('JX Playfair Display')));
  }
});

test('all 10 new styles apply with look reset and restore cleanly on None', () => {
  const newIds = [
    'karaoke_fill',
    'power_words',
    'neon_glow',
    'gradient_pop',
    'impact_slam',
    'underline_swipe',
    'chat_bubble',
    'pop_3d',
    'size_focus',
    'editorial_mix',
  ];
  const initialLook = {
    font: 'anton',
    anim: 'rise',
    animOut: 'fade',
    animSpeed: 1.4,
    outline: 'thick',
    box: 'dark',
    dx: 0.05,
    dy: -0.05,
    zoom: 1.15,
    rotate: 6,
  };
  const base = {
    mode: 'words',
    words: [
      { t0: 0, t1: 0.4, text: 'Hello', brk: true },
      { t0: 0.4, t1: 0.8, text: 'world' },
    ],
    look: initialLook,
  };

  for (const id of newIds) {
    const applied = applyCaptionOps(base, [{ op: 'phrase_style', phraseStyle: id, applyToAll: true }], { durationSec: 5 });
    assert.equal(applied.ok, true, id);
    assert.equal(applied.captions.phraseStyle, id);
    assert.equal(applied.captions.look?.font, undefined);
    assert.equal(applied.captions.look?.anim, undefined);
    assert.equal(applied.captions.look?.outline, undefined);

    const cleared = applyCaptionOps(applied.captions, [{ op: 'phrase_style', phraseStyle: null, applyToAll: true }], { durationSec: 5 });
    assert.equal(cleared.ok, true, `${id} clear`);
    assert.equal(cleared.captions.phraseStyle, undefined);
    assert.deepEqual(cleared.captions.look, initialLook);
  }
});

test('app fonts use @fontsource packages without next/font/google and without package-lock.json', () => {
  const layout = fs.readFileSync('app/layout.tsx', 'utf8');
  assert.equal(layout.includes('next/font/google'), false);
  assert.equal(layout.includes('@fontsource/plus-jakarta-sans/500.css'), true);
  assert.equal(layout.includes('@fontsource/plus-jakarta-sans/600.css'), true);
  assert.equal(layout.includes('@fontsource/plus-jakarta-sans/700.css'), true);
  assert.equal(layout.includes('@fontsource/dm-sans/400.css'), true);
  assert.equal(layout.includes('@fontsource/dm-sans/500.css'), true);
  assert.equal(layout.includes('@fontsource/dm-sans/600.css'), true);
  assert.equal(layout.includes('@fontsource/jetbrains-mono/400.css'), true);
  assert.equal(layout.includes('@fontsource/jetbrains-mono/500.css'), true);

  const globals = fs.readFileSync('app/globals.css', 'utf8');
  assert.equal(globals.includes("--font-jakarta: 'Plus Jakarta Sans'"), true);
  assert.equal(globals.includes("--font-dm-sans: 'DM Sans'"), true);
  assert.equal(globals.includes("--font-jetbrains: 'JetBrains Mono'"), true);

  const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
  assert.equal(pkg.dependencies['@fontsource/plus-jakarta-sans'], '6.0.2');
  assert.equal(pkg.dependencies['@fontsource/dm-sans'], '6.0.2');
  assert.equal(pkg.dependencies['@fontsource/jetbrains-mono'], '6.0.3');
  assert.equal(fs.existsSync('package-lock.json'), false);
  assert.equal(fs.existsSync('bun.lock'), true);
});


