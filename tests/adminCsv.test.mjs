import { describe, expect, test } from 'bun:test';
import { buildCsv, escapeCsvValue } from '../lib/admin/format.ts';

describe('admin CSV export helpers', () => {
  test('quotes commas, quotes, and newlines properly', () => {
    expect(escapeCsvValue('hello, world')).toBe('"hello, world"');
    expect(escapeCsvValue('say "hi"')).toBe('"say ""hi"""');
    expect(escapeCsvValue('line1\nline2')).toBe('"line1\nline2"');
  });

  test('prefixes spreadsheet formula injection characters (=, +, -, @)', () => {
    expect(escapeCsvValue('=SUM(A1:A2)')).toBe("'=SUM(A1:A2)");
    expect(escapeCsvValue('+123')).toBe("'+123");
    expect(escapeCsvValue('-cmd')).toBe("'-cmd");
    expect(escapeCsvValue('@evil')).toBe("'@evil");
  });

  test('caps CSV output at 1,000 rows and excludes secret columns', () => {
    const rows = Array.from({ length: 1205 }, (_, i) => ({
      created_at: `2026-12-19T10:00:00Z`,
      level: 'error',
      source: 'story_llm',
      message: `msg ${i}`,
      apiKey: 'sk-FAKEKEY0000000000000',
    }));
    const csv = buildCsv(
      rows,
      [
        { header: 'created_at', value: (r) => r.created_at },
        { header: 'level', value: (r) => r.level },
        { header: 'source', value: (r) => r.source },
        { header: 'message', value: (r) => r.message },
      ],
      1000
    );
    const lines = csv.split('\n');
    expect(lines.length).toBe(1001); // 1 header + 1000 rows
    expect(csv.includes('sk-FAKEKEY')).toBe(false);
    expect(csv.includes('apiKey')).toBe(false);
  });
});
