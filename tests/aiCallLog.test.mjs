import test from 'node:test';
import assert from 'node:assert/strict';

import {
  clearCallLog,
  formatCallLogText,
  getCallLog,
  MAX_CALL_LOG_ENTRIES,
  recordCallLog,
} from '../lib/ai/callLog.ts';

test('callLog enforces 30-entry ring buffer, strict whitelist, scrubbing, and clear', () => {
  clearCallLog();

  for (let i = 0; i < 35; i += 1) {
    recordCallLog(
      {
        at: 1000 + i,
        provider: 'gemini',
        model: 'gemini-4-helium',
        purpose: 'plan',
        status: i === 34 ? 429 : 200,
        ok: i !== 34,
        kind: i === 34 ? 'rate' : undefined,
        providerMessage: `Bearer secretTokenABC sk-fakekey987654321 msg #${i}`,
        attempt: 1,
        latencyMs: 500 + i,
        maxTokensSent: 12000,
        streamed: true,
        keyLabel: 'MyPrimaryKeyName',
        // @ts-expect-error verify non-whitelisted fields are stripped
        prompt: 'TOP SECRET PROMPT',
        apiKey: 'AIzaSyShouldNeverBeStored12345',
        output: 'TOP SECRET OUTPUT',
      },
      'AIzaSyShouldNeverBeStored12345'
    );
  }

  const log = getCallLog();
  assert.equal(log.length, MAX_CALL_LOG_ENTRIES);
  assert.equal(log[0].at, 1005);
  assert.equal(log[log.length - 1].at, 1034);

  const last = log[log.length - 1];
  assert.equal(last.keyLabel, 'MyPr');
  assert.equal('prompt' in last, false);
  assert.equal('apiKey' in last, false);
  assert.equal('output' in last, false);
  assert.equal(last.providerMessage?.includes('secretTokenABC'), false);
  assert.equal(last.providerMessage?.includes('sk-fakekey'), false);

  const formatted = formatCallLogText(log);
  assert.ok(formatted.includes('gemini/gemini-4-helium'));
  assert.ok(formatted.includes('HTTP 429'));
  assert.equal(formatted.includes('TOP SECRET'), false);

  clearCallLog();
  assert.deepEqual(getCallLog(), []);
});
