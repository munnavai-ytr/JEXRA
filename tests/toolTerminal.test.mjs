import test from 'node:test';
import assert from 'node:assert/strict';

import {
  executeTerminalCommand,
  getRegisteredCommands,
  MAX_COMMAND_ARGS,
  MAX_COMMAND_INPUT_LENGTH,
  MAX_OUTPUT_LINES,
  MAX_TERMINAL_LOG_ENTRIES,
  tokenizeCommandInput,
} from '../lib/terminal/commandRegistry.ts';
import { appendTerminalLog } from '../lib/terminal/progressLog.ts';
import { alignScript } from '../lib/sync/voiceTimeline.ts';
import { createInitialCheckpoint } from '../lib/codeVideo/checkpoint.ts';

test('1. Command registry executes help, status, timeline, checkpoint, models, logs, and clear deterministically', () => {
  const registeredNames = getRegisteredCommands().map((c) => c.name);
  assert.ok(registeredNames.includes('help'));
  assert.ok(registeredNames.includes('sync-check'));
  assert.ok(registeredNames.includes('timeline'));
  assert.ok(registeredNames.includes('status'));
  assert.ok(registeredNames.includes('checkpoint'));
  assert.ok(registeredNames.includes('models'));
  assert.ok(registeredNames.includes('logs'));
  assert.ok(registeredNames.includes('clear'));

  const tl = alignScript(
    ['First sentence.', 'Second sentence.'],
    [
      { start: 0.1, end: 3.1 },
      { start: 3.5, end: 7.8 },
    ],
    8.0
  );

  const cp = createInitialCheckpoint({
    projectId: 'proj-term-1',
    fingerprintInput: {
      title: 'Term Test',
      inputMode: 'script',
      activeRawText: 'First sentence. Second sentence.',
      aspect: '9:16',
      duration: '15s',
      resolution: '720p',
      fps: 30,
      qualityMode: 'fast',
      styleId: 'auto',
    },
    modelUsed: 'gemini-2.5-flash',
  });
  cp.stages.understand.status = 'COMPLETED';
  cp.stages.plan.status = 'COMPLETED';
  cp.lastPercent = 36;

  const ctx = {
    timeline: tl,
    checkpoint: cp,
    progress: {
      stage: 'build',
      stageLabel: 'Building scenes',
      message: 'Writing animations...',
      percent: 58,
      modelUsed: 'gemini-2.5-flash',
      elapsedSec: 12,
    },
    models: {
      activeModel: 'gemini-2.5-flash',
      backupModels: ['gemini-2.5-flash-lite'],
      availableCount: 4,
      ttsModelCount: 1,
    },
    logs: [
      {
        id: '1',
        timestamp: '00:02',
        level: 'info',
        source: 'plan',
        message: 'Planning shots...',
      },
      {
        id: '2',
        timestamp: '00:08',
        level: 'success',
        source: 'sync-check',
        message: 'PASS: synced',
      },
    ],
  };

  const helpRes = executeTerminalCommand('help', ctx);
  assert.equal(helpRes.ok, true);
  assert.ok(helpRes.lines.some((l) => l.text.includes('sync-check')));

  const helpSync = executeTerminalCommand('help sync-check', ctx);
  assert.equal(helpSync.ok, true);
  assert.ok(helpSync.lines[0].text.includes('sync-check'));

  const statusRes = executeTerminalCommand('status', ctx);
  assert.equal(statusRes.ok, true);
  assert.ok(statusRes.lines.some((l) => l.text.includes('58%')));
  assert.ok(statusRes.lines.some((l) => l.text.includes('understand, plan')));

  const tlRes = executeTerminalCommand('timeline', ctx);
  assert.equal(tlRes.ok, true);
  assert.ok(tlRes.lines.some((l) => l.text.includes('Sentences: 2')));

  const tlIdxRes = executeTerminalCommand('timeline 1', ctx);
  assert.equal(tlIdxRes.ok, true);
  assert.ok(tlIdxRes.lines.some((l) => l.text === 'Second sentence.'));

  const invalidIdxRes = executeTerminalCommand('timeline 99', ctx);
  assert.equal(invalidIdxRes.ok, false);
  assert.equal(invalidIdxRes.code, 'INVALID_ARGS');

  const cpRes = executeTerminalCommand('checkpoint', ctx);
  assert.equal(cpRes.ok, true);
  assert.ok(cpRes.lines.some((l) => l.text.includes('COMPLETED')));

  const modelsRes = executeTerminalCommand('models', ctx);
  assert.equal(modelsRes.ok, true);
  assert.ok(modelsRes.lines.some((l) => l.text.includes('gemini-2.5-flash-lite')));

  const logsRes = executeTerminalCommand('logs sync-check', ctx);
  assert.equal(logsRes.ok, true);
  assert.ok(logsRes.lines.some((l) => l.text.includes('PASS: synced')));

  const clearRes = executeTerminalCommand('clear', ctx);
  assert.equal(clearRes.ok, true);
  assert.equal(clearRes.action, 'clear');
});

test('2. sync-check reports PASS when synced and FAIL with violations when drifted', () => {
  const tl = alignScript(
    ['Beat one.', 'Beat two.'],
    [
      { start: 0.1, end: 3.1 },
      { start: 3.5, end: 7.8 },
    ],
    8.0
  );
  // Boundary between Beat one and Beat two is 3.3s

  const passRes = executeTerminalCommand('sync-check', {
    timeline: tl,
    scenes: [
      { id: 's1', start: 0, end: 3.3 },
      { id: 's2', start: 3.3, end: 8.0 },
    ],
  });
  assert.equal(passRes.ok, true);
  assert.equal(passRes.lines[0].level, 'success');
  assert.ok(passRes.lines[0].text.startsWith('PASS:'));

  const failRes = executeTerminalCommand('sync-check', {
    timeline: tl,
    scenes: [
      { id: 's1', start: 0, end: 4.5 },
      { id: 's2', start: 4.5, end: 8.0 },
    ],
  });
  assert.equal(failRes.ok, true);
  assert.equal(failRes.lines[0].level, 'error');
  assert.ok(failRes.lines[0].text.startsWith('FAIL:'));
  assert.ok(failRes.lines.some((l) => l.text.includes('Violation:')));
});

test('3. Unknown or unsafe commands fail cleanly with UNKNOWN_COMMAND without executing code', () => {
  for (const cmd of ['foobar', 'eval "process.exit(1)"', 'bash -c ls', 'rm -rf /', 'help nope']) {
    const res = executeTerminalCommand(cmd, {});
    assert.equal(res.ok, false);
    assert.equal(res.code, 'UNKNOWN_COMMAND');
    assert.equal(res.lines[0].level, 'error');
    assert.ok(res.lines[0].text.includes('Unknown command'));
  }

  const emptyRes = executeTerminalCommand('   ', {});
  assert.equal(emptyRes.ok, false);
  assert.equal(emptyRes.code, 'EMPTY');
});

test('4. Command limits reject oversized input/args, cap output lines, and cap/sanitize live logs', () => {
  // Input length limit
  const longCmd = `status ${'a'.repeat(MAX_COMMAND_INPUT_LENGTH)}`;
  const longRes = executeTerminalCommand(longCmd, {});
  assert.equal(longRes.ok, false);
  assert.equal(longRes.code, 'INPUT_TOO_LONG');

  // Arg count limit
  const manyArgs = Array.from({ length: MAX_COMMAND_ARGS + 1 }, (_, i) => `arg${i}`).join(' ');
  const argsRes = executeTerminalCommand(`logs ${manyArgs}`, {});
  assert.equal(argsRes.ok, false);
  assert.equal(argsRes.code, 'TOO_MANY_ARGS');

  // Quoted tokenization sanity
  assert.deepEqual(tokenizeCommandInput('logs "model switch" ok'), ['logs', 'model switch', 'ok']);

  // Output line cap
  const manySentences = Array.from({ length: MAX_OUTPUT_LINES + 30 }, (_, i) => `Line ${i}.`);
  const bigTl = alignScript(
    manySentences,
    manySentences.map((_, i) => ({ start: i + 0.1, end: i + 0.9 })),
    manySentences.length
  );
  const bigRes = executeTerminalCommand('timeline', { timeline: bigTl });
  assert.equal(bigRes.ok, true);
  assert.equal(bigRes.truncated, true);
  assert.equal(bigRes.lines.length, MAX_OUTPUT_LINES);
  assert.equal(bigRes.lines[MAX_OUTPUT_LINES - 1].level, 'warn');

  // Live progress log cap + deduplication + secret redaction
  let logs = [];
  logs = appendTerminalLog(logs, {
    level: 'info',
    source: 'plan',
    message: 'Using AIzaSyDummySecretApiKeyValue1234567890',
    elapsedSec: 3,
  });
  assert.equal(logs.length, 1);
  assert.ok(!logs[0].message.includes('AIzaSy'));
  assert.ok(logs[0].message.includes('[redacted-key]'));

  // Immediate duplicate suppression
  logs = appendTerminalLog(logs, {
    level: 'info',
    source: 'plan',
    message: 'Using AIzaSyDummySecretApiKeyValue1234567890',
    elapsedSec: 4,
  });
  assert.equal(logs.length, 1);

  for (let i = 0; i < MAX_TERMINAL_LOG_ENTRIES + 40; i++) {
    logs = appendTerminalLog(logs, {
      level: 'info',
      source: 'stream',
      message: `Event ${i}`,
      elapsedSec: i,
    });
  }
  assert.equal(logs.length, MAX_TERMINAL_LOG_ENTRIES);
  assert.equal(logs[logs.length - 1].message, `Event ${MAX_TERMINAL_LOG_ENTRIES + 39}`);
});
