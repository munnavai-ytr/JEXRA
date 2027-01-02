import test from 'node:test';
import assert from 'node:assert/strict';
import { shouldSleepPreview } from '../lib/gfx/previewSleep.ts';

test('shouldSleepPreview returns false when userEnabled is false regardless of flags', () => {
  const bools = [false, true];
  for (const aiVoiceBusy of bools) {
    for (const voiceReading of bools) {
      for (const voicePickerOpen of bools) {
        for (const exporting of bools) {
          assert.equal(
            shouldSleepPreview({
              aiVoiceBusy,
              voiceReading,
              voicePickerOpen,
              exporting,
              userEnabled: false,
            }),
            false
          );
        }
      }
    }
  }
});

test('shouldSleepPreview matches truth table when userEnabled is true', () => {
  const bools = [false, true];
  for (const aiVoiceBusy of bools) {
    for (const voiceReading of bools) {
      for (const voicePickerOpen of bools) {
        for (const exporting of bools) {
          const expected = aiVoiceBusy || voiceReading || voicePickerOpen || exporting;
          assert.equal(
            shouldSleepPreview({
              aiVoiceBusy,
              voiceReading,
              voicePickerOpen,
              exporting,
              userEnabled: true,
            }),
            expected
          );
        }
      }
    }
  }
});
