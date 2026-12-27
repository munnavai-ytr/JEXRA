import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildConnectSettingsUrl,
  buildNewProjectResumeUrl,
  buildNewProjectReturnUrl,
  sanitizeReturnPath,
} from '../lib/connections/redirect.ts';

test('sanitizeReturnPath allows safe internal relative paths and preserves queries', () => {
  assert.equal(sanitizeReturnPath('/'), '/');
  assert.equal(sanitizeReturnPath('/new?resume=1'), '/new?resume=1');
  assert.equal(sanitizeReturnPath('/new?project=proj_123'), '/new?project=proj_123');
});

test('sanitizeReturnPath blocks external URLs, protocol-relative, backslashes, and schemes', () => {
  assert.equal(sanitizeReturnPath('https://evil.com/phish'), '/');
  assert.equal(sanitizeReturnPath('//evil.com/phish'), '/');
  assert.equal(sanitizeReturnPath('///new?resume=1'), '/');
  assert.equal(sanitizeReturnPath('/\\evil.com'), '/');
  assert.equal(sanitizeReturnPath('javascript:alert(1)'), '/');
  assert.equal(sanitizeReturnPath('%2f%2fevil.com'), '/');
  assert.equal(sanitizeReturnPath('/new\nLocation: evil'), '/');
  assert.equal(sanitizeReturnPath(undefined), '/');
});

test('URL builders produce sanitized internal URLs', () => {
  assert.equal(
    buildConnectSettingsUrl('elevenlabs', 'https://evil.com'),
    '/settings?connect=elevenlabs&return=%2F'
  );
  assert.equal(
    buildConnectSettingsUrl('elevenlabs', '/new?resume=1'),
    '/settings?connect=elevenlabs&return=%2Fnew%3Fresume%3D1'
  );
  assert.equal(buildNewProjectResumeUrl(), '/new?resume=1');
  assert.equal(buildNewProjectReturnUrl('draft'), '/new?resume=1');
  assert.equal(buildNewProjectReturnUrl('p1'), '/new?project=p1');
});
