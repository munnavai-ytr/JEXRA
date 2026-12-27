import test from 'node:test';
import assert from 'node:assert/strict';
import { buildExportFileName } from '../lib/export/index.ts';

const FIXED_DATE = new Date(2026, 11, 26, 14, 5); // 20261226-1405

test('buildExportFileName preserves Bengali Unicode letters and combining marks', () => {
  const name = buildExportFileName('সূর্য ও গ্রহ', FIXED_DATE);
  assert.match(name, /^jexra-.*-20261226-1405\.mp4$/);
  assert.ok(name.includes('সূর্য'), `expected Bengali in ${name}`);
  assert.ok(name.includes('গ্রহ'), `expected Bengali in ${name}`);
});

test('buildExportFileName strips emoji and slashes and caps slug at 40 chars', () => {
  const withEmoji = buildExportFileName('🚀 My/Awesome: Video * Test?!', FIXED_DATE);
  assert.equal(withEmoji, 'jexra-my-awesome-video-test-20261226-1405.mp4');

  const longTitle = 'A very very long video title that definitely exceeds forty characters easily';
  const longName = buildExportFileName(longTitle, FIXED_DATE);
  const slug = longName.replace(/^jexra-/, '').replace(/-20261226-1405\.mp4$/, '');
  assert.ok(slug.length > 0 && slug.length <= 40, `slug length=${slug.length}`);
});

test('buildExportFileName falls back to video for empty or punctuation-only titles', () => {
  assert.equal(buildExportFileName('', FIXED_DATE), 'jexra-video-20261226-1405.mp4');
  assert.equal(buildExportFileName('🔥 /// ???', FIXED_DATE), 'jexra-video-20261226-1405.mp4');
});

test('buildExportFileName handles invalid Date without throwing', () => {
  const name = buildExportFileName('Test', new Date('invalid'));
  assert.equal(name, 'jexra-test-19700101-0000.mp4');
});
