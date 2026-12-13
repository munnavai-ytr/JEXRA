import test from 'node:test';
import assert from 'node:assert/strict';

import {
  drawCaptionOverlay,
  getActiveCaptionCue,
  resolveCaptionTimeline,
} from '../lib/captions/captionOverlay.ts';
import {
  DEFAULT_CAPTION_SETTINGS,
  normalizeCaptionSettings,
} from '../lib/captions/types.ts';
import { buildScriptOnlyTimeline } from '../lib/sync/voiceTimeline.ts';

function createSpyCanvasContext() {
  const ops = [];
  const state = {
    font: '16px sans-serif',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    fillStyle: '#ffffff',
    strokeStyle: '#000000',
    lineWidth: 1,
    lineJoin: 'miter',
  };

  const ctx = {
    get font() {
      return state.font;
    },
    set font(v) {
      ops.push({ type: 'set:font', value: v });
      state.font = v;
    },
    get textAlign() {
      return state.textAlign;
    },
    set textAlign(v) {
      ops.push({ type: 'set:textAlign', value: v });
      state.textAlign = v;
    },
    get textBaseline() {
      return state.textBaseline;
    },
    set textBaseline(v) {
      ops.push({ type: 'set:textBaseline', value: v });
      state.textBaseline = v;
    },
    get fillStyle() {
      return state.fillStyle;
    },
    set fillStyle(v) {
      ops.push({ type: 'set:fillStyle', value: v });
      state.fillStyle = v;
    },
    get strokeStyle() {
      return state.strokeStyle;
    },
    set strokeStyle(v) {
      ops.push({ type: 'set:strokeStyle', value: v });
      state.strokeStyle = v;
    },
    get lineWidth() {
      return state.lineWidth;
    },
    set lineWidth(v) {
      ops.push({ type: 'set:lineWidth', value: v });
      state.lineWidth = v;
    },
    get lineJoin() {
      return state.lineJoin;
    },
    set lineJoin(v) {
      ops.push({ type: 'set:lineJoin', value: v });
      state.lineJoin = v;
    },
    save() {
      ops.push({ type: 'save' });
    },
    restore() {
      ops.push({ type: 'restore' });
    },
    measureText(text) {
      ops.push({ type: 'measureText', text });
      return { width: text.length * 14 };
    },
    fillText(text, x, y, maxWidth) {
      ops.push({
        type: 'fillText',
        text,
        x,
        y,
        maxWidth,
        fillStyle: state.fillStyle,
      });
    },
    strokeText(text, x, y, maxWidth) {
      ops.push({ type: 'strokeText', text, x, y, maxWidth });
    },
    beginPath() {
      ops.push({ type: 'beginPath' });
    },
    roundRect(x, y, w, h, radii) {
      ops.push({ type: 'roundRect', x, y, w, h, radii });
    },
    rect(x, y, w, h) {
      ops.push({ type: 'rect', x, y, w, h });
    },
    fill() {
      ops.push({ type: 'fill', fillStyle: state.fillStyle });
    },
    stroke() {
      ops.push({ type: 'stroke' });
    },
  };

  return { ctx, ops };
}

test('Captions: mode Off draws strictly nothing (0 canvas calls)', () => {
  const timeline = buildScriptOnlyTimeline({
    text: 'First sentence for testing. Second sentence follows smoothly.',
    targetDuration: 8,
  });

  const spy = createSpyCanvasContext();
  const result = drawCaptionOverlay(spy.ctx, {
    width: 1080,
    height: 1920,
    t: 1.5,
    timeline,
    captions: { mode: 'off', position: 'bottom', size: 'md' },
  });

  assert.equal(result.rendered, false);
  assert.equal(result.mode, 'off');
  assert.equal(spy.ops.length, 0);

  // Undefined/missing caption settings default to Off and also draw nothing
  const defaultResult = drawCaptionOverlay(spy.ctx, {
    width: 1080,
    height: 1920,
    t: 1.5,
    timeline,
    captions: undefined,
  });
  assert.equal(defaultResult.rendered, false);
  assert.equal(defaultResult.mode, 'off');
  assert.equal(spy.ops.length, 0);
});

test('Captions: Subtitle mode renders full sentence only inside [0, duration)', () => {
  const timeline = buildScriptOnlyTimeline({
    sentences: [
      'The market opens with crisp morning energy.',
      'Hold your focus on key levels today.',
    ],
    targetDuration: 10,
  });

  const beforeStart = createSpyCanvasContext();
  const outBefore = drawCaptionOverlay(beforeStart.ctx, {
    width: 1080,
    height: 1920,
    t: -0.25,
    timeline,
    captions: { mode: 'subtitle', position: 'bottom', size: 'md' },
  });
  assert.equal(outBefore.rendered, false);
  assert.equal(beforeStart.ops.length, 0);

  const afterEnd = createSpyCanvasContext();
  const outAfter = drawCaptionOverlay(afterEnd.ctx, {
    width: 1080,
    height: 1920,
    t: timeline.duration,
    timeline,
    captions: { mode: 'subtitle', position: 'bottom', size: 'md' },
  });
  assert.equal(outAfter.rendered, false);
  assert.equal(afterEnd.ops.length, 0);

  const active = createSpyCanvasContext();
  const res = drawCaptionOverlay(active.ctx, {
    width: 1080,
    height: 1920,
    t: 1.2,
    timeline,
    captions: { mode: 'subtitle', position: 'top', size: 'lg' },
  });
  assert.equal(res.rendered, true);
  assert.equal(res.mode, 'subtitle');

  const fillTexts = active.ops.filter((o) => o.type === 'fillText');
  assert.ok(fillTexts.length >= 1);
  assert.equal(
    fillTexts.map((o) => o.text).join(' '),
    'The market opens with crisp morning energy.'
  );
});

test('Captions: Smart Caption chunks sentences into 2-4 words with gold active word highlight and supports Bengali', () => {
  const timeline = buildScriptOnlyTimeline({
    sentences: [
      'Smart captions break long sentences into crisp readable phrases cleanly.',
      'আজকের নতুন গল্প এখান থেকে শুরু হচ্ছে।',
    ],
    targetDuration: 12,
  });

  const s0 = timeline.sentences[0];
  const cueEn = getActiveCaptionCue(timeline, (s0.start + s0.end) * 0.5, 'smart');
  assert.ok(cueEn);
  assert.equal(cueEn.mode, 'smart');
  assert.ok(cueEn.words.length >= 1 && cueEn.words.length <= 4);
  assert.ok(cueEn.words.some((w) => w.isActive));

  const spyEn = createSpyCanvasContext();
  const drawEn = drawCaptionOverlay(spyEn.ctx, {
    width: 1080,
    height: 1920,
    t: (s0.start + s0.end) * 0.5,
    timeline,
    captions: { mode: 'smart', position: 'center', size: 'md' },
  });
  assert.equal(drawEn.rendered, true);
  const goldWordDraws = spyEn.ops.filter(
    (o) => o.type === 'fillText' && o.fillStyle === '#F5C451'
  );
  assert.equal(goldWordDraws.length, 1);

  const s1 = timeline.sentences[1];
  const spyBn = createSpyCanvasContext();
  const drawBn = drawCaptionOverlay(spyBn.ctx, {
    width: 1080,
    height: 1920,
    t: (s1.start + s1.end) * 0.5,
    timeline,
    captions: { mode: 'smart', position: 'bottom', size: 'sm' },
  });
  assert.equal(drawBn.rendered, true);
  const fontSets = spyBn.ops.filter((o) => o.type === 'set:font');
  assert.ok(fontSets.some((o) => String(o.value).includes('Noto Sans Bengali')));
});

test('Captions: normalizeCaptionSettings and resolveCaptionTimeline stay backward-compatible', () => {
  const def = normalizeCaptionSettings(null);
  assert.deepEqual(def, DEFAULT_CAPTION_SETTINGS);

  const partial = normalizeCaptionSettings({ mode: 'smart' });
  assert.deepEqual(partial, { mode: 'smart', position: 'bottom', size: 'md' });

  const invalid = normalizeCaptionSettings({
    mode: 'bogus',
    position: 'diagonal',
    size: 'xxl',
  });
  assert.deepEqual(invalid, DEFAULT_CAPTION_SETTINGS);

  const fallbackTl = resolveCaptionTimeline({
    scriptText: 'One line. Two lines.',
    durationSec: 6,
  });
  assert.ok(fallbackTl);
  assert.equal(fallbackTl.sentences.length, 2);
  assert.equal(fallbackTl.duration, 6);
});
