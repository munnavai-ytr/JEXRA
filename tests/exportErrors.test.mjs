import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyExportRuntimeError,
  describeExportError,
  ExportError,
} from '../lib/export/index.ts';

test('describeExportError maps every error kind calmly with no internal leaks', () => {
  const kinds = [
    'unsupported',
    'encoder_config',
    'encoder_runtime',
    'memory',
    'context_lost',
    'audio_missing',
    'render_blank',
    'unknown',
  ];

  for (const kind of kinds) {
    const err = new ExportError(kind, 'SECRET_INTERNAL_STACK at /app/foo.ts:99', 'strategy: S4');
    const desc = describeExportError(err, { quality: 'high' });
    assert.ok(desc, `kind ${kind} should produce a description`);
    assert.ok(desc.message.length > 0);
    assert.equal(desc.message.includes('SECRET_INTERNAL_STACK'), false);
    assert.equal(desc.message.includes('/app/'), false);
    assert.equal(desc.diagnostics, 'strategy: S4');
  }

  assert.equal(describeExportError(new ExportError('cancelled')), null);
  assert.equal(
    describeExportError(new ExportError('unsupported'))?.message,
    "This browser can't export MP4 yet. Try Chrome on Android or desktop."
  );
  assert.equal(
    describeExportError(new ExportError('memory'))?.message,
    'Export stopped — your phone ran out of memory. Try Fast (720p).'
  );
  assert.equal(
    describeExportError(new ExportError('context_lost'))?.message,
    'Graphics were interrupted. Try again.'
  );

  const blankDesc = describeExportError(new ExportError('render_blank'));
  assert.equal(
    blankDesc?.message,
    'The graphics engine returned an empty picture on this phone. Try Fast (720p) or restart the app.'
  );
  assert.equal(blankDesc?.action, 'Try again');
  assert.equal(blankDesc?.secondaryAction, 'Use Fast (720p)');
});

test('classifyExportRuntimeError maps common DOM/WebCodecs errors cleanly', () => {
  assert.equal(classifyExportRuntimeError(new Error('Out of memory')).kind, 'memory');
  assert.equal(classifyExportRuntimeError(new Error('WebGL context lost')).kind, 'context_lost');
  assert.equal(classifyExportRuntimeError(new Error('AbortError cancelled')).kind, 'cancelled');
  assert.equal(classifyExportRuntimeError(new Error('Codec configure failed')).kind, 'encoder_config');
  assert.equal(classifyExportRuntimeError(new Error('Format not supported')).kind, 'unsupported');
});
