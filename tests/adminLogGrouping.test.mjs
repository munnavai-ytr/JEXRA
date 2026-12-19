import { describe, expect, test } from 'bun:test';
import {
  MAX_DETAIL_COPY_BYTES,
  MAX_GROUP_EXPANDED_ROWS,
  flushRealtimeBuffer,
  formatLogDetailText,
  groupDuplicateLogs,
  mergeLogsByCursor,
} from '../lib/admin/logTools.ts';

function makeLog(overrides = {}) {
  return {
    id: overrides.id ?? 'log-1',
    created_at: overrides.created_at ?? '2026-12-19T10:00:00Z',
    user_id: overrides.user_id ?? '12345678-aaaa-bbbb-cccc-000000000000',
    level: overrides.level ?? 'error',
    source: overrides.source ?? 'story_llm',
    message: overrides.message ?? 'Rate limit exceeded',
    detail: overrides.detail ?? { code: 'rate', provider: 'openrouter' },
    app_version: overrides.app_version ?? '0.1.0',
    reviewed: overrides.reviewed ?? false,
  };
}

describe('groupDuplicateLogs', () => {
  test('groups by code + source + message head, tracks first/last seen, caps expanded rows at 20', () => {
    const logs = Array.from({ length: 25 }, (_, i) =>
      makeLog({
        id: `id-${i}`,
        created_at: new Date(Date.parse('2026-12-19T10:00:00Z') + i * 60_000).toISOString(),
      })
    );
    logs.push(makeLog({ id: 'other-1', source: 'story_export', message: 'OOM', detail: { code: 'oom' } }));

    const grouped = groupDuplicateLogs(logs);
    expect(grouped.length).toBe(2);
    expect(grouped[0].count).toBe(25);
    expect(grouped[0].rows.length).toBe(MAX_GROUP_EXPANDED_ROWS);
    expect(grouped[0].firstSeen).toBe('2026-12-19T10:00:00.000Z');
    expect(grouped[0].lastSeen).toBe(new Date(Date.parse('2026-12-19T10:00:00Z') + 24 * 60_000).toISOString());
    expect(grouped[0].latest.id).toBe('id-24');
    expect(grouped[1].count).toBe(1);
  });
});

describe('mergeLogsByCursor', () => {
  test('appends new rows without duplicates', () => {
    const existing = [makeLog({ id: 'a' }), makeLog({ id: 'b' })];
    const incoming = [makeLog({ id: 'b' }), makeLog({ id: 'c' })];
    const merged = mergeLogsByCursor(existing, incoming);
    expect(merged.map((r) => r.id)).toEqual(['a', 'b', 'c']);
  });
});

describe('flushRealtimeBuffer', () => {
  test('dedupes, prepends newest first, and enforces memory cap', () => {
    const current = Array.from({ length: 5 }, (_, i) =>
      makeLog({
        id: `cur-${i}`,
        created_at: new Date(1000 * (10 - i)).toISOString(),
      })
    );
    const buffered = [
      makeLog({ id: 'cur-0', created_at: new Date(10_000).toISOString() }),
      makeLog({ id: 'new-1', created_at: new Date(20_000).toISOString() }),
      makeLog({ id: 'new-2', created_at: new Date(25_000).toISOString() }),
    ];

    const res = flushRealtimeBuffer(current, buffered, false, 6);
    expect(res.addedCount).toBe(2);
    expect(res.rows.length).toBe(6);
    expect(res.rows[0].id).toBe('new-2');
    expect(res.rows[1].id).toBe('new-1');

    const uncapped = flushRealtimeBuffer(current, buffered, true, 6);
    expect(uncapped.rows.length).toBe(7);
  });
});

describe('formatLogDetailText', () => {
  test('includes structured header and truncates at 4 KB', () => {
    const huge = makeLog({
      detail: { code: 'rate', provider: 'groq', payload: 'x'.repeat(10_000) },
    });
    const text = formatLogDetailText(huge);
    expect(text.includes('Code: rate')).toBe(true);
    expect(text.includes('Provider: groq')).toBe(true);
    expect(text.length).toBeLessThanOrEqual(MAX_DETAIL_COPY_BYTES);
    expect(text.endsWith('...[truncated]')).toBe(true);
  });
});
