import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ACTION_TOAST_MS,
  SHORT_TOAST_MS,
  WARN_ERROR_TOAST_MS,
  isSameToast,
  olderToastIds,
  pickVisibleToast,
  toastDurationMs,
} from '../lib/ui/toastPolicy.ts';

test('toastDurationMs returns null when durationMs is 0', () => {
  assert.equal(toastDurationMs({ type: 'info', durationMs: 0 }), null);
  assert.equal(toastDurationMs({ type: 'error', durationMs: 0 }), null);
});

test('toastDurationMs respects explicit custom duration different from store default', () => {
  assert.equal(toastDurationMs({ type: 'success', durationMs: 7000 }), 7000);
  assert.equal(toastDurationMs({ type: 'info', durationMs: 1800 }), 1800);
});

test('toastDurationMs uses 5000ms for action toasts even with default 4500', () => {
  assert.equal(
    toastDurationMs({
      type: 'success',
      durationMs: 4500,
      actionLabel: 'Undo',
      onAction: () => {},
    }),
    ACTION_TOAST_MS
  );
  assert.equal(
    toastDurationMs({
      type: 'info',
      actionLabel: 'Undo',
      onAction: () => {},
    }),
    ACTION_TOAST_MS
  );
});

test('toastDurationMs uses 2600ms for success/info and 4500ms for warning/error', () => {
  assert.equal(toastDurationMs({ type: 'success', durationMs: 4500 }), SHORT_TOAST_MS);
  assert.equal(toastDurationMs({ type: 'info' }), SHORT_TOAST_MS);
  assert.equal(toastDurationMs({ type: 'warning', durationMs: 4500 }), WARN_ERROR_TOAST_MS);
  assert.equal(toastDurationMs({ type: 'error' }), WARN_ERROR_TOAST_MS);
});

test('pickVisibleToast and olderToastIds keep only the newest toast', () => {
  assert.equal(pickVisibleToast([]), null);
  assert.deepEqual(olderToastIds([]), []);
  assert.deepEqual(olderToastIds([{ id: 'a' }]), []);

  const list = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  assert.deepEqual(pickVisibleToast(list), { id: 'c' });
  assert.deepEqual(olderToastIds(list), ['a', 'b']);
});

test('isSameToast compares type and title only', () => {
  assert.equal(
    isSameToast(
      { type: 'success', title: 'Performance mode on' },
      { type: 'success', title: 'Performance mode on' }
    ),
    true
  );
  assert.equal(
    isSameToast(
      { type: 'success', title: 'Performance mode on' },
      { type: 'success', title: 'Performance mode off' }
    ),
    false
  );
  assert.equal(
    isSameToast(
      { type: 'success', title: 'Saved' },
      { type: 'error', title: 'Saved' }
    ),
    false
  );
  assert.equal(isSameToast(null, { type: 'info', title: 'Hi' }), false);
});
