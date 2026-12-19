import { describe, expect, it } from 'bun:test';
import {
  applyEventToRollup,
  createUsageLedger,
  hourBucket,
  sanitizeUsageEvent,
} from '../lib/ai/usage/ledger.ts';
import { estimateCostUsd } from '../lib/ai/usage/pricing.ts';

function fakeAdapter(opts = {}) {
  const events = [];
  const rollups = new Map();
  let nextId = 1;
  return {
    persistent: opts.persistent ?? true,
    events,
    rollups,
    async init() {
      if (opts.failInit) throw new Error('IDB blocked');
    },
    async appendBatch(batch) {
      if (opts.failWrite) throw new Error('Quota exceeded');
      const out = [];
      for (const ev of batch) {
        const stored = { ...ev, id: nextId++ };
        events.push(stored);
        out.push(stored);
        const k = `${hourBucket(ev.ts)}:${ev.keyId}:${ev.model}`;
        rollups.set(k, applyEventToRollup(rollups.get(k), ev));
      }
      return out;
    },
    async getAllEvents() {
      return events.slice();
    },
    async getAllRollups() {
      return Array.from(rollups.values());
    },
    async prune(now, maxRawEvents, maxRawAgeMs, maxRollupAgeMs) {
      const minRaw = now - maxRawAgeMs;
      const kept = events.filter((e) => e.ts >= minRaw);
      events.length = 0;
      events.push(...(kept.length > maxRawEvents ? kept.slice(-maxRawEvents) : kept));
      const minB = hourBucket(now - maxRollupAgeMs);
      for (const [k, r] of rollups.entries()) {
        if (r.bucket < minB) rollups.delete(k);
      }
    },
    async clear() {
      events.length = 0;
      rollups.clear();
    },
  };
}

describe('usage ledger', () => {
  it('strips unexpected fields so secrets and prompts never enter ledger', () => {
    const clean = sanitizeUsageEvent({
      ts: 1_700_000_000_000,
      keyId: 'k1',
      providerId: 'openai',
      model: 'gpt-4o-mini',
      op: 'chat',
      ok: true,
      ms: 420,
      tokensIn: 120,
      tokensOut: 340,
      // @ts-expect-error testing runtime stripping
      secret: 'sk-TESTKEY00000000',
      prompt: 'secret story text',
      baseUrl: 'https://example.com',
    });
    expect('secret' in clean).toBe(false);
    expect('prompt' in clean).toBe(false);
    expect('baseUrl' in clean).toBe(false);
    expect(clean.providerId).toBe('openai');
    expect(clean.tokensIn).toBe(120);
  });

  it('batches writes, updates hourly rollups, and filters meta ops by default', async () => {
    const adapter = fakeAdapter();
    let nowVal = 1_700_000_000_000;
    const ledger = createUsageLedger({
      adapter,
      now: () => nowVal,
      debounceMs: 1000,
    });

    ledger.recordUsage({
      ts: nowVal,
      keyId: 'key-1',
      providerId: 'openrouter',
      model: 'openai/gpt-4o-mini',
      op: 'chat',
      ok: true,
      ms: 800,
      tokensIn: 100,
      tokensOut: 200,
      costUsd: 0.002,
    });
    ledger.recordUsage({
      ts: nowVal + 5000,
      keyId: 'key-1',
      providerId: 'openrouter',
      model: 'openai/gpt-4o-mini',
      op: 'test',
      ok: true,
      ms: 300,
    });
    ledger.recordUsage({
      ts: nowVal + 10_000,
      keyId: 'key-1',
      providerId: 'openrouter',
      model: 'openai/gpt-4o-mini',
      op: 'chat',
      ok: false,
      kind: 'rate',
      status: 429,
      ms: 500,
    });

    await ledger.flush();

    const chatOnly = await ledger.queryEvents();
    expect(chatOnly.length).toBe(2);

    const withMeta = await ledger.queryEvents({ includeMeta: true });
    expect(withMeta.length).toBe(3);

    const rollups = await ledger.queryRollups();
    expect(rollups.length).toBe(1);
    expect(rollups[0].requests).toBe(3);
    expect(rollups[0].okCount).toBe(2);
    expect(rollups[0].errCount).toBe(1);
    expect(rollups[0].errByKind.rate).toBe(1);
    expect(rollups[0].tokensIn).toBe(100);
    expect(rollups[0].tokensOut).toBe(200);
    expect(rollups[0].hasCost).toBe(true);
    expect(rollups[0].costUsd).toBeCloseTo(0.002, 6);
  });

  it('prunes raw events by count and age, and rollups by age', async () => {
    const adapter = fakeAdapter();
    const nowVal = 1_750_000_000_000;
    const ledger = createUsageLedger({
      adapter,
      now: () => nowVal,
      maxRawEvents: 5,
      maxRawAgeMs: 10_000,
      maxRollupAgeMs: 20_000,
      pruneEveryWrites: 2,
    });

    // Old event beyond raw age
    ledger.recordUsage({
      ts: nowVal - 30_000,
      keyId: 'k1',
      providerId: 'gemini',
      model: 'gemini-2.5-flash',
      op: 'chat',
      ok: true,
      ms: 100,
    });
    for (let i = 0; i < 7; i++) {
      ledger.recordUsage({
        ts: nowVal - 5000 + i * 100,
        keyId: 'k1',
        providerId: 'gemini',
        model: 'gemini-2.5-flash',
        op: 'chat',
        ok: true,
        ms: 100 + i,
      });
    }
    await ledger.flush();
    await ledger.pruneNow();

    const kept = await ledger.queryEvents();
    expect(kept.length).toBe(5);
    expect(kept.every((e) => e.ts >= nowVal - 10_000)).toBe(true);
  });

  it('falls back cleanly to in-memory when storage fails', async () => {
    const broken = fakeAdapter({ failInit: true, persistent: true });
    const ledger = createUsageLedger({ adapter: broken, debounceMs: 500 });
    ledger.recordUsage({
      ts: 1_700_000_000_000,
      keyId: 'k1',
      providerId: 'groq',
      model: 'llama-3.3-70b',
      op: 'chat',
      ok: true,
      ms: 250,
    });
    await ledger.flush();
    expect(ledger.isPersistent()).toBe(false);
    expect(ledger.getRecent(5).length).toBe(1);
    const stats = await ledger.getStorageStats();
    expect(stats.persistent).toBe(false);
    expect(stats.eventCount).toBe(1);
  });

  it('clears all events and rollups cleanly', async () => {
    const adapter = fakeAdapter();
    const ledger = createUsageLedger({ adapter });
    ledger.recordUsage({
      ts: 1_700_000_000_000,
      keyId: 'k1',
      providerId: 'openai',
      model: 'gpt-4o-mini',
      op: 'chat',
      ok: true,
      ms: 150,
    });
    await ledger.flush();
    await ledger.clearUsage();
    expect(ledger.getRecent(10).length).toBe(0);
    expect((await ledger.queryEvents()).length).toBe(0);
    expect((await ledger.queryRollups()).length).toBe(0);
  });

  it('never invents prices for unknown models and supports free models', () => {
    expect(estimateCostUsd('gpt-4o-mini', 1000, 1000)).toBeUndefined();
    expect(estimateCostUsd('meta-llama/llama-3:free', 1000, 1000)).toBe(0);
    expect(
      estimateCostUsd('openai/gpt-4o-mini', 1_000_000, 500_000, {
        priceIn: 0.15,
        priceOut: 0.6,
      })
    ).toBeCloseTo(0.45, 6);
  });
});
