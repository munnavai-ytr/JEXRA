import test from 'node:test';
import assert from 'node:assert/strict';
import { planExport, runExportFrameLoop } from '../lib/export/index.ts';

test('runExportFrameLoop applies back-pressure, closes every frame, preserves chunk order, and runs cleanup', async () => {
  const plan = planExport({ durationSec: 0.5, fps: 24, quality: 'low' });
  const closed = [];
  const timestamps = [];
  let queue = 0;
  let waitedForQueue = 0;
  let cleaned = false;

  const fakeEncoder = {
    get encodeQueueSize() {
      return queue;
    },
    encode(frame, opts) {
      timestamps.push({ ts: frame.timestamp, keyFrame: Boolean(opts?.keyFrame) });
      queue += 3; // rapidly crosses highWater=8
    },
    async flush() {},
    close() {},
  };

  await runExportFrameLoop({
    plan,
    encoder: fakeEncoder,
    queueHighWater: 8,
    yieldEvery: 4,
    renderFrame(idx, _t, timestampUs) {
      return {
        timestamp: timestampUs,
        close() {
          closed.push(idx);
        },
      };
    },
    yieldTick: async () => {
      if (queue > 8) waitedForQueue += 1;
      queue = Math.max(0, queue - 4);
    },
    onCleanup: () => {
      cleaned = true;
    },
  });

  assert.equal(timestamps.length, plan.frames);
  assert.equal(closed.length, plan.frames);
  assert.ok(waitedForQueue > 0, 'expected back-pressure yield while queue > highWater');
  assert.equal(timestamps[0].keyFrame, true);
  assert.equal(cleaned, true);

  for (let i = 1; i < timestamps.length; i += 1) {
    assert.ok(timestamps[i].ts > timestamps[i - 1].ts);
  }
});

test('runExportFrameLoop stops within one iteration on abort and runs cleanup', async () => {
  const plan = planExport({ durationSec: 2, fps: 30, quality: 'medium' });
  const ctrl = new AbortController();
  let encoded = 0;
  let cleaned = false;

  const fakeEncoder = {
    encodeQueueSize: 0,
    encode() {
      encoded += 1;
      if (encoded === 3) ctrl.abort();
    },
    async flush() {},
    close() {},
  };

  await assert.rejects(
    () =>
      runExportFrameLoop({
        plan,
        encoder: fakeEncoder,
        signal: ctrl.signal,
        renderFrame(_idx, _t, timestampUs) {
          return { timestamp: timestampUs, close() {} };
        },
        yieldTick: async () => {},
        onCleanup: () => {
          cleaned = true;
        },
      }),
    /cancelled/i
  );

  assert.equal(encoded, 3);
  assert.equal(cleaned, true);
});

test('runExportFrameLoop runs cleanup and closes frame when encoder throws mid-loop', async () => {
  const plan = planExport({ durationSec: 1, fps: 24, quality: 'low' });
  let closed = 0;
  let cleaned = false;

  const fakeEncoder = {
    encodeQueueSize: 0,
    encode() {
      throw new Error('Out of memory');
    },
    async flush() {},
    close() {},
  };

  await assert.rejects(
    () =>
      runExportFrameLoop({
        plan,
        encoder: fakeEncoder,
        renderFrame(_idx, _t, timestampUs) {
          return {
            timestamp: timestampUs,
            close() {
              closed += 1;
            },
          };
        },
        yieldTick: async () => {},
        onCleanup: () => {
          cleaned = true;
        },
      }),
    /Out of memory/
  );

  assert.equal(closed, 1);
  assert.equal(cleaned, true);
});
