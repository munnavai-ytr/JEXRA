import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CAPTION_DX_MAX,
  CAPTION_DX_MIN,
  CAPTION_DY_MAX,
  CAPTION_DY_MIN,
  CAPTION_OVERLAY_CIRCLE_SIZE_PX,
  CAPTION_OVERLAY_TOUCH_SIZE_PX,
  CAPTION_ROTATE_MAX,
  CAPTION_ROTATE_MIN,
  CAPTION_ZOOM_MAX,
  CAPTION_ZOOM_MIN,
  clampCaptionRotate,
  computeCaptionOverlayButtonPositions,
  dxToSliderValue,
  dyToSliderValue,
  formatSignedInt,
  isCaptionBasicModified,
  moveCaptionLookByDeltaPx,
  normalizeCaptionRotateDeg,
  percentToZoom,
  sliderValueToDx,
  sliderValueToDy,
  transformCaptionLookFromCornerHandle,
  zoomToPercent,
} from '../lib/edit/captionBoxMath.ts';

test('slider conversions map cleanly between (-100..100 / 50..200) and normalized look ranges', () => {
  assert.equal(dxToSliderValue(0), 0);
  assert.equal(dxToSliderValue(CAPTION_DX_MAX), 100);
  assert.equal(dxToSliderValue(CAPTION_DX_MIN), -100);
  assert.equal(sliderValueToDx(0), 0);
  assert.equal(sliderValueToDx(150), CAPTION_DX_MAX);
  assert.equal(sliderValueToDx(-150), CAPTION_DX_MIN);

  assert.equal(dyToSliderValue(0), 0);
  assert.equal(dyToSliderValue(CAPTION_DY_MAX), 100);
  assert.equal(dyToSliderValue(CAPTION_DY_MIN), -100);
  assert.equal(sliderValueToDy(0), 0);
  assert.equal(sliderValueToDy(100), CAPTION_DY_MAX);

  assert.equal(zoomToPercent(1), 100);
  assert.equal(zoomToPercent(0.2), 50);
  assert.equal(zoomToPercent(3), 200);
  assert.equal(percentToZoom(50), CAPTION_ZOOM_MIN);
  assert.equal(percentToZoom(200), CAPTION_ZOOM_MAX);
  assert.equal(percentToZoom(125), 1.25);

  assert.equal(clampCaptionRotate(90), 90);
  assert.equal(clampCaptionRotate(-90), -90);
  assert.equal(clampCaptionRotate(180), 180);
  assert.equal(clampCaptionRotate(-180), -180);
  assert.equal(clampCaptionRotate(210), CAPTION_ROTATE_MAX);
  assert.equal(clampCaptionRotate(-210), CAPTION_ROTATE_MIN);
  assert.equal(normalizeCaptionRotateDeg(190), -170);
  assert.equal(normalizeCaptionRotateDeg(-190), 170);
  assert.equal(normalizeCaptionRotateDeg(180), 180);
  assert.equal(formatSignedInt(0), '0');
  assert.equal(formatSignedInt(12.4), '+12');
  assert.equal(formatSignedInt(-7.6), '-8');
});

test('moveCaptionLookByDeltaPx scales by stage size and respects visible vertical band', () => {
  const moved = moveCaptionLookByDeltaPx(0, 0, 100, -50, 500, 1000, 0.7);
  assert.equal(moved.dx, 0.2);
  assert.equal(moved.dy, -0.05);

  // Near bottom preset (yRatio = 0.85), max dy clamps at 0.95 - 0.85 = 0.10
  const clampedDown = moveCaptionLookByDeltaPx(0, 0, 0, 400, 500, 1000, 0.85);
  assert.equal(clampedDown.dy, 0.1);

  // Near top preset (yRatio = 0.15), min dy clamps at 0.05 - 0.15 = -0.10
  const clampedUp = moveCaptionLookByDeltaPx(0, 0, 0, -400, 500, 1000, 0.15);
  assert.equal(clampedUp.dy, -0.1);
});

test('transformCaptionLookFromCornerHandle computes zoom and circular rotation clamped cleanly', () => {
  // Drag twice as far along the same +45deg ray => zoom doubles (up to max 2.0), rotate unchanged
  const scaled = transformCaptionLookFromCornerHandle({
    startZoom: 1,
    startRotate: 0,
    centerPxX: 100,
    centerPxY: 100,
    startClientX: 140,
    startClientY: 140,
    curClientX: 180,
    curClientY: 180,
  });
  assert.equal(scaled.zoom, 2);
  assert.equal(scaled.rotate, 0);

  // Rotate +45 deg around center keeping distance (start angle 0deg -> cur angle 45deg)
  const rotated = transformCaptionLookFromCornerHandle({
    startZoom: 1,
    startRotate: 0,
    centerPxX: 100,
    centerPxY: 100,
    startClientX: 200,
    startClientY: 100,
    curClientX: 170.71,
    curClientY: 170.71,
  });
  assert.ok(Math.abs(rotated.zoom - 1) < 0.02);
  assert.equal(rotated.rotate, 45);

  // Rotate past +180 deg wraps cleanly into [-180, 180]
  const wrapped = transformCaptionLookFromCornerHandle({
    startZoom: 1,
    startRotate: 170,
    centerPxX: 100,
    centerPxY: 100,
    startClientX: 200,
    startClientY: 100,
    curClientX: 170.71,
    curClientY: 170.71,
  });
  assert.equal(wrapped.rotate, -145);
});

test('isCaptionBasicModified detects default vs adjusted basic transform values', () => {
  assert.equal(isCaptionBasicModified(undefined), false);
  assert.equal(isCaptionBasicModified({ font: 'modern', zoom: 1, dx: 0, dy: 0, rotate: 0 }), false);
  assert.equal(isCaptionBasicModified({ dx: 0.05 }), true);
  assert.equal(isCaptionBasicModified({ zoom: 1.1 }), true);
  assert.equal(isCaptionBasicModified({ rotate: -5 }), true);
});

test('computeCaptionOverlayButtonPositions places 28px circles outside corners and clamps 44px touch targets inside video stage', () => {
  const circleR = CAPTION_OVERLAY_CIRCLE_SIZE_PX * 0.5;
  const touchR = CAPTION_OVERLAY_TOUCH_SIZE_PX * 0.5;

  // 1) Centered box: every button circle edge sits strictly outside the box bounds
  const pos = computeCaptionOverlayButtonPositions({
    cx: 180,
    cy: 400,
    boxW: 200,
    boxH: 80,
    rotationRad: 0,
    stageW: 360,
    stageH: 640,
  });
  const left = 180 - 100;
  const right = 180 + 100;
  const top = 400 - 40;
  const bottom = 400 + 40;

  assert.ok(pos.reset.x + circleR < left);
  assert.ok(pos.reset.y + circleR < top);
  assert.ok(pos.edit.x - circleR > right);
  assert.ok(pos.edit.y + circleR < top);
  assert.ok(pos.transform.x - circleR > right);
  assert.ok(pos.transform.y - circleR > bottom);

  // 2) Wide phrase near stage side edges + top/bottom extremes: keep 44px targets inside stage
  const wide = computeCaptionOverlayButtonPositions({
    cx: 180,
    cy: 25,
    boxW: 332,
    boxH: 140,
    rotationRad: Math.PI / 6,
    stageW: 360,
    stageH: 640,
  });
  for (const btn of [wide.reset, wide.edit, wide.transform]) {
    assert.ok(btn.x - touchR >= 0 && btn.x + touchR <= 360, `button x=${btn.x} must stay tappable inside [0, 360]`);
    assert.ok(btn.y - touchR >= 0 && btn.y + touchR <= 640, `button y=${btn.y} must stay tappable inside [0, 640]`);
  }
});

