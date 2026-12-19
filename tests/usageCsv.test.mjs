import { describe, expect, it } from 'bun:test';
import { CSV_HEADERS, escapeCsvCell, formatUsageCsv } from '../lib/ai/usage/ledger.ts';

describe('usage CSV export', () => {
  it('neutralizes formula injection characters and quotes commas/newlines', () => {
    expect(escapeCsvCell('=SUM(A1:A2)')).toBe("'=SUM(A1:A2)");
    expect(escapeCsvCell('+cmd|calc')).toBe("'+cmd|calc");
    expect(escapeCsvCell('-1+2')).toBe("'-1+2");
    expect(escapeCsvCell('@foo')).toBe("'@foo");
    expect(escapeCsvCell('a,"b"\nc')).toBe('"a,""b""\nc"');
  });

  it('omits keyId and labels and outputs exact whitelisted columns', () => {
    const csv = formatUsageCsv([
      {
        ts: Date.UTC(2026, 11, 19, 10, 0, 0),
        keyId: 'SECRET_LOCAL_KEY_ID',
        providerId: 'openrouter',
        model: '=evil-model,name',
        op: 'chat',
        ok: true,
        ms: 850,
        tokensIn: 120,
        tokensOut: 240,
        attempt: 1,
        finish: 'stop',
        costUsd: 0.00045,
      },
    ]);

    const lines = csv.split('\n');
    expect(lines[0]).toBe(CSV_HEADERS.join(','));
    expect(csv).not.toContain('SECRET_LOCAL_KEY_ID');
    expect(csv).not.toContain('keyId');
    expect(csv).not.toContain('label');
    expect(lines[1]).toContain('"\'=evil-model,name"');
    expect(lines[1]).toContain('2026-12-19T10:00:00.000Z');
    expect(lines[1]).toContain('0.000450');
  });
});
