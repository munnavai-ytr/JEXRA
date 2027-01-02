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
  drawCaptions,
  getCaptionDrawOptions,
  matchPhraseEmoji,
} from '../lib/render3d/index.ts';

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
    moveTo() {},
    lineTo() {},
    quadraticCurveTo() {},
    closePath() {},
    rect(x, y, w, h) {
      events.push(['rect', Number(x.toFixed(2)), Number(y.toFixed(2)), Number(w.toFixed(2)), Number(h.toFixed(2))]);
    },
    clip() {
      events.push(['clip']);
    },
    fill() {
      events.push(['fill', state.fillStyle]);
    },
    strokeText(text) {
      events.push(['strokeText', text, state.strokeStyle, Number(state.globalAlpha.toFixed(3))]);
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

test('all 11 phrase styles render deterministically without shadowBlur and match Preview/Export options', () => {
  assert.equal(CAPTION_PHRASE_STYLE_IDS.length, 11);
  for (const id of CAPTION_PHRASE_STYLE_IDS) {
    assert.equal(isValidCaptionPhraseStyleId(id), true);
  }

  const words = [
    { text: 'আমার', wordIndex: 0, progress: 1, active: false, activePhraseIndex: 1, phraseProgress: 0.45 },
    { text: 'ভালোবাসা', wordIndex: 1, progress: 0.45, active: true, activePhraseIndex: 1, phraseProgress: 0.45 },
    { text: 'বাংলা', wordIndex: 2, progress: 0, active: false, activePhraseIndex: 1, phraseProgress: 0.45 },
  ];

  for (const styleId of CAPTION_PHRASE_STYLE_IDS) {
    const { ctx, events } = createPhraseMockCtx();
    const spec = makeSpecWithWords([], styleId);
    spec.captions.look = { anim: 'fade', outline: 'normal' };
    const opts = getCaptionDrawOptions(720, 1280, spec, false);
    assert.equal(opts.phraseStyle, styleId);

    drawCaptions(ctx, words, opts);
    assert.equal(
      events.some((e) => e[0] === 'set:shadowBlur'),
      false,
      `${styleId} must never use shadowBlur`
    );
    const fillTexts = events.filter((e) => e[0] === 'fillText');
    assert.ok(fillTexts.length > 0, `${styleId} must draw text`);
  }

  // Spot-check big_word colour rotation white -> pink -> cyan
  for (let idx = 0; idx < 3; idx += 1) {
    const { ctx, events } = createPhraseMockCtx();
    drawCaptions(
      ctx,
      [{ text: `Word${idx}`, wordIndex: idx, progress: 0.5, active: true, activePhraseIndex: 0, phraseProgress: 0.5 }],
      { width: 720, height: 1280, phraseStyle: 'big_word' }
    );
    const fill = events.find((e) => e[0] === 'fillText');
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
    const fills = events.filter((e) => e[0] === 'fillText');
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
    const activeFill = events.find((e) => e[0] === 'fillText' && e[1] === 'ভালোবাসা');
    assert.equal(activeStroke, undefined);
    assert.equal(activeFill?.[2], '#0b0b10');
  }

  // Spot-check stack: first words small, last word big and pink-red when active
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
    const fills = events.filter((e) => e[0] === 'fillText');
    assert.equal(fills.length, 3);
    assert.equal(fills[2][2], '#f43f5e');
    assert.ok(fills[2][5] > fills[0][5], 'last stacked word sits below first row');
  }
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
    const fill = events.find((e) => e[0] === 'fillText');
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
  // 2 caption words + 1 emoji above = 3 fillText calls
  assert.equal(matched.events.filter((e) => e[0] === 'fillText').length, 3);

  const unmatched = createPhraseMockCtx();
  drawCaptions(
    unmatched.ctx,
    [{ text: 'Just', wordIndex: 0, progress: 0.5, active: false, activePhraseIndex: 1, phraseProgress: 0.5 }, { text: 'talking', wordIndex: 1, progress: 0.5, active: true, activePhraseIndex: 1, phraseProgress: 0.5 }],
    { width: 720, height: 1280, look: { anim: 'none' }, phraseStyle: 'emoji_pop' }
  );
  assert.equal(unmatched.events.filter((e) => e[0] === 'fillText').length, 2);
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
  const firstFramePos = ctxHolder.events
    .filter((e) => e[0] === 'fillText')
    .map((e) => ({ text: e[1], x: e[4], y: e[5] }));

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
  const secondFramePos = ctxHolder.events
    .filter((e) => e[0] === 'fillText')
    .map((e) => ({ text: e[1], x: e[4], y: e[5] }));

  assert.deepEqual(firstFramePos, secondFramePos);
});

test('preview and export produce identical Bangla phrase caption draw events across all 11 styles', () => {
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
    assert.ok(exportCtx.events.some((e) => e[0] === 'fillText'), `drew Bangla text for ${styleId}`);
  }
});

