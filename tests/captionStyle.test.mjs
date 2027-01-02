import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CAPTION_COLOR_HEX,
  CAPTION_COLORS,
  CAPTION_POSITION_Y,
  CAPTION_POSITIONS,
  CAPTION_PRESETS,
  CAPTION_SIZE_RATIOS,
  CAPTION_SIZES,
  captionStyleId,
  clampCaptionSizeStep,
  DEFAULT_CAPTION_STYLE,
  getCaptionPreset,
  parseCaptionStyleId,
} from '../lib/render3d/captions.ts';
import {
  applyCaptionOps,
  formatCaptionStyleSummary,
  resolveMergedCaptionStyleId,
} from '../lib/edit/captionOps.ts';

test('default and m-white-lower resolve to the exact default preset object', () => {
  const def = getCaptionPreset('default');
  const alias = getCaptionPreset('m-white-lower');
  const missing = getCaptionPreset('not-a-valid-style');

  assert.equal(def, CAPTION_PRESETS.default);
  assert.equal(alias, CAPTION_PRESETS.default);
  assert.equal(missing, CAPTION_PRESETS.default);
});

test('all size/color/position combinations round-trip through parseCaptionStyleId and respect safe area', () => {
  for (const size of CAPTION_SIZES) {
    for (const color of CAPTION_COLORS) {
      for (const position of CAPTION_POSITIONS) {
        const id = captionStyleId({ size, color, position });
        const parsed = parseCaptionStyleId(id);
        assert.deepEqual(parsed, { size, color, position });

        const preset = getCaptionPreset(id);
        assert.equal(preset.fillColor.toLowerCase(), CAPTION_COLOR_HEX[color].toLowerCase());
        assert.equal(preset.baseHeightRatio, CAPTION_SIZE_RATIOS[size]);
        assert.ok(preset.strokeColor && preset.strokeWidthRatio > 0);
        // Safe vertical band: never clipped off top or bottom
        assert.ok(preset.yRatio >= 0.12 && preset.yRatio <= 0.88);
        assert.ok(Math.abs(preset.yRatio - CAPTION_POSITION_Y[position]) < 0.08);
      }
    }
  }
});

test('parseCaptionStyleId rejects malformed ids', () => {
  assert.equal(parseCaptionStyleId(''), null);
  assert.equal(parseCaptionStyleId('xl-rainbow-top'), null);
  assert.equal(parseCaptionStyleId('huge-white-lower'), null);
  assert.equal(parseCaptionStyleId('m-white-center'), null);
  assert.equal(parseCaptionStyleId('m-white-lower-extra'), null);
});

test('clampCaptionSizeStep clamps at s and xl bounds', () => {
  assert.equal(clampCaptionSizeStep('m', 1), 'l');
  assert.equal(clampCaptionSizeStep('m', 2), 'xl');
  assert.equal(clampCaptionSizeStep('l', 2), 'xl');
  assert.equal(clampCaptionSizeStep('m', -1), 's');
  assert.equal(clampCaptionSizeStep('s', -2), 's');
});

test('applyCaptionOps merges partial style patches and marks redundant style edits', () => {
  const base = { mode: 'words', words: [{ t0: 0, t1: 0.5, text: 'Hi' }], stylePreset: 'default' };

  const bigger = applyCaptionOps(base, [{ op: 'style', style: { sizeDelta: 1 } }], {
    durationSec: 4,
  });
  assert.equal(bigger.ok, true);
  assert.equal(bigger.captions.stylePreset, 'l-white-lower');
  assert.equal(bigger.redundantCount, 0);

  const colorChange = applyCaptionOps(
    bigger.captions,
    [{ op: 'style', style: { color: 'yellow' } }],
    { durationSec: 4 }
  );
  assert.equal(colorChange.ok, true);
  assert.equal(colorChange.captions.stylePreset, 'l-yellow-lower');
  assert.equal(formatCaptionStyleSummary(colorChange.captions.stylePreset), 'L · yellow · lower');

  const redundant = applyCaptionOps(
    colorChange.captions,
    [{ op: 'style', style: { color: 'yellow' } }],
    { durationSec: 4 }
  );
  assert.equal(redundant.ok, true);
  assert.equal(redundant.redundantCount, 1);
  assert.equal(redundant.totalCount, 1);
  assert.match(redundant.redundantReason ?? '', /already use/i);

  assert.equal(
    resolveMergedCaptionStyleId(undefined, { size: DEFAULT_CAPTION_STYLE.size }),
    'm-white-lower'
  );
});
