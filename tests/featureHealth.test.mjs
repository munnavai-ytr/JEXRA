import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatFeatureHealthReport,
  runFeatureHealthChecks,
  scrubHealthText,
} from '../lib/diagnostics/featureHealth.ts';

test('scrubHealthText redacts API keys, tokens, and query secrets', () => {
  const fakeSk = 'sk' + '-1234567890abcdef';
  const scrubbed = scrubHealthText(
    `Err ${fakeSk} Bearer abc.def.ghi ?token=secret999&ok=1`
  );
  assert.equal(scrubbed.includes('1234567890abcdef'), false);
  assert.equal(scrubbed.includes('abc.def.ghi'), false);
  assert.equal(scrubbed.includes('secret999'), false);
  assert.match(scrubbed, /\[redacted/);
});

test('runFeatureHealthChecks isolates failures, enforces timeouts, and formats reports', async () => {
  const report = await runFeatureHealthChecks(
    [
      {
        id: 'ok_probe',
        label: 'Fast check',
        run: () => ({ status: 'ok', reason: 'Working properly.' }),
      },
      {
        id: 'throw_probe',
        label: 'Crash check',
        run: () => {
          throw new Error('Boom with Bearer secretToken123');
        },
      },
      {
        id: 'hang_probe',
        label: 'Slow check',
        timeoutMs: 25,
        run: () => new Promise(() => {}),
      },
      {
        id: 'warn_probe',
        label: 'Warn check',
        run: () => ({ status: 'warn', reason: 'Not connected.' }),
      },
    ],
    {
      nowIso: () => '2026-12-28T01:00:00.000Z',
      lastErrors: [
        'e1',
        'e2',
        'e3',
        'e4',
        'e5',
        'e6-should-be-dropped',
      ],
    }
  );

  assert.equal(report.passed, 1);
  assert.equal(report.warnings, 1);
  assert.equal(report.failed, 2);
  assert.equal(report.lastErrors.length, 5);
  assert.equal(report.rows.find((r) => r.id === 'throw_probe')?.reason.includes('secretToken123'), false);
  assert.match(report.rows.find((r) => r.id === 'hang_probe')?.reason ?? '', /Timed out/);

  const text = formatFeatureHealthReport(report);
  assert.match(text, /OK Fast check/);
  assert.match(text, /! Warn check/);
  assert.match(text, /FAIL Crash check/);
  assert.match(text, /Last errors:/);
});
