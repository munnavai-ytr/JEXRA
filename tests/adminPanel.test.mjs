import test from 'node:test';
import assert from 'node:assert/strict';

import {
  BACKUP_PASSWORD_LOCKOUT_MS,
  computeErrorTrendSummary,
  createInitialThrottleState,
  getRemainingLockoutSeconds,
  MAX_BACKUP_PASSWORD_ATTEMPTS,
  normalizeAdminUserOverviewRow,
  recordBackupPasswordFailure,
} from '../lib/admin/adminUtils.ts';
import { sanitizeErrorDetail } from '../lib/logging/errorLogger.ts';

test('backup password throttle locks for 60s after 5 failures', () => {
  let state = createInitialThrottleState();
  const baseMs = 1_700_000_000_000;

  for (let i = 1; i < MAX_BACKUP_PASSWORD_ATTEMPTS; i++) {
    state = recordBackupPasswordFailure(state, baseMs + i * 1000);
    assert.equal(state.failedAttempts, i);
    assert.equal(state.lockedUntilMs, null);
    assert.equal(getRemainingLockoutSeconds(state, baseMs + i * 1000), 0);
  }

  // 5th failure triggers 60s lock
  const lockTriggerMs = baseMs + 5000;
  state = recordBackupPasswordFailure(state, lockTriggerMs);
  assert.equal(state.lockedUntilMs, lockTriggerMs + BACKUP_PASSWORD_LOCKOUT_MS);
  assert.equal(getRemainingLockoutSeconds(state, lockTriggerMs), 60);
  assert.equal(getRemainingLockoutSeconds(state, lockTriggerMs + 25_000), 35);
  assert.equal(
    getRemainingLockoutSeconds(state, lockTriggerMs + BACKUP_PASSWORD_LOCKOUT_MS),
    0
  );
});

test('normalizeAdminUserOverviewRow handles anonymous and registered profiles', () => {
  const anon = normalizeAdminUserOverviewRow({
    id: 'user-anon-1',
    display_name: 'Creator',
    is_anonymous: true,
    created_at: '2026-12-01T00:00:00Z',
    last_sign_in_at: '2026-12-10T10:00:00Z',
    project_count: 3,
    error_count: 1,
  });
  assert.equal(anon.displayName, 'Anonymous');
  assert.equal(anon.isAnonymous, true);
  assert.equal(anon.projectCount, 3);
  assert.equal(anon.errorCount, 1);

  const reg = normalizeAdminUserOverviewRow({
    user_id: 'user-reg-2',
    name: 'Munna',
    is_anonymous: false,
    projects_count: 12,
    errors_count: 0,
  });
  assert.equal(reg.id, 'user-reg-2');
  assert.equal(reg.displayName, 'Munna');
  assert.equal(reg.isAnonymous, false);
  assert.equal(reg.projectCount, 12);
});

test('computeErrorTrendSummary separates errors from model_health switches', () => {
  const now = new Date('2026-12-11T12:00:00Z').getTime();
  const logs = [
    {
      id: '1',
      created_at: '2026-12-11T11:00:00Z',
      user_id: 'u1',
      level: 'error',
      source: 'generation_pipeline',
      message: 'Failed',
      detail: null,
      app_version: '0.1.0',
    },
    {
      id: '2',
      created_at: '2026-12-11T09:00:00Z',
      user_id: 'u1',
      level: 'warn',
      source: 'autosave',
      message: 'Warn',
      detail: null,
      app_version: '0.1.0',
    },
    {
      id: '3',
      created_at: '2026-12-10T10:00:00Z',
      user_id: 'u2',
      level: 'error',
      source: 'react_boundary',
      message: 'Prev day error',
      detail: null,
      app_version: '0.1.0',
    },
    {
      id: '4',
      created_at: '2026-12-11T10:30:00Z',
      user_id: 'u1',
      level: 'info',
      source: 'model_health',
      message: 'Switched model',
      detail: null,
      app_version: '0.1.0',
    },
  ];

  const trend = computeErrorTrendSummary(logs, now);
  assert.equal(trend.errorsLast24h, 2);
  assert.equal(trend.errorsPrev24h, 1);
  assert.equal(trend.delta24h, 1);
  assert.equal(trend.switchesLast24h, 1);
});

test('sanitizeErrorDetail redacts passwords, OTPs, and Gemini keys', () => {
  const cleaned = sanitizeErrorDetail({
    stage: 'plan',
    password: 'super-secret-password',
    otpCode: '123456',
    apiKey: 'AIzaSyDummySecretValue1234567890',
    nested: {
      note: 'Key AIzaSyAnotherLeak12345678901234 failed',
    },
  });

  assert.equal(cleaned?.stage, 'plan');
  assert.equal(cleaned?.password, '[REDACTED]');
  assert.equal(cleaned?.otpCode, '[REDACTED]');
  assert.equal(cleaned?.apiKey, '[REDACTED]');
  assert.equal(
    cleaned?.nested && typeof cleaned.nested === 'object'
      ? cleaned.nested.note
      : '',
    'Key [REDACTED_KEY] failed'
  );
});
