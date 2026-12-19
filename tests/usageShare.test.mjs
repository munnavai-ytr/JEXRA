import { describe, expect, it } from 'bun:test';
import {
  DAILY_EVENT_CAP,
  SHARE_PREF_KEY,
  SHARE_QUEUE_KEY,
  createUsageSharer,
} from '../lib/ai/usage/share.ts';

function memStorage() {
  const map = new Map();
  return {
    map,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

describe('anonymous usage sharing', () => {
  it('defaults ON, masks custom providers & models, and strips secrets', async () => {
    const storage = memStorage();
    const sent = [];
    const sharer = createUsageSharer({
      storage,
      getUserId: () => 'user-1',
      insertRows: async (rows) => {
        sent.push(...rows);
        return { error: null };
      },
    });

    expect(sharer.isSharingEnabled()).toBe(true);

    sharer.trackLlm({
      providerId: 'custom',
      model: 'my-secret-local-llm-v1',
      ok: true,
      ms: 912,
      tokensIn: 50,
      tokensOut: 150,
    });
    await sharer.flush();

    expect(sent.length).toBe(1);
    expect(sent[0].provider).toBe('custom');
    expect(sent[0].model).toBe('custom');
    expect(JSON.stringify(sent[0])).not.toContain('my-secret-local-llm-v1');
    expect('keyId' in sent[0]).toBe(false);
  });

  it('silently skips when signed out', async () => {
    const storage = memStorage();
    let calls = 0;
    const sharer = createUsageSharer({
      storage,
      getUserId: () => null,
      insertRows: async () => {
        calls += 1;
        return { error: null };
      },
    });

    sharer.trackLlm({ providerId: 'gemini', model: 'gemini-2.5-flash', ok: true, ms: 500 });
    await sharer.flush();
    expect(calls).toBe(0);
    expect(sharer.getBufferSize()).toBe(0);
  });

  it('clears buffer and queued retries immediately when opted out', async () => {
    const storage = memStorage();
    storage.setItem(SHARE_QUEUE_KEY, JSON.stringify([{ event_type: 'llm' }]));
    const sharer = createUsageSharer({
      storage,
      getUserId: () => 'user-1',
      insertRows: async () => ({ error: null }),
    });

    sharer.trackFunnel('idea', 'proj-1');
    expect(sharer.getBufferSize()).toBe(1);

    sharer.setSharingEnabled(false);
    expect(storage.getItem(SHARE_PREF_KEY)).toBe('0');
    expect(sharer.getBufferSize()).toBe(0);
    expect(storage.getItem(SHARE_QUEUE_KEY)).toBeNull();
  });

  it('dedupes funnel steps per session and disables session on table-missing error', async () => {
    const storage = memStorage();
    let calls = 0;
    const sharer = createUsageSharer({
      storage,
      getUserId: () => 'user-1',
      insertRows: async () => {
        calls += 1;
        return { error: { code: '42P01', message: 'relation app_usage_events does not exist' } };
      },
    });

    sharer.trackFunnel('idea', 's1');
    sharer.trackFunnel('idea', 's1');
    sharer.trackFunnel('review', 's1');
    expect(sharer.getBufferSize()).toBe(2);

    await sharer.flush();
    expect(calls).toBe(1);
    expect(sharer.isDisabledForSession()).toBe(true);

    sharer.trackFunnel('saved', 's1');
    await sharer.flush();
    expect(calls).toBe(1);
  });

  it('queues transient errors and enforces daily cap', async () => {
    const storage = memStorage();
    let fail = true;
    const sharer = createUsageSharer({
      storage,
      getUserId: () => 'user-1',
      insertRows: async () => (fail ? { error: { code: '500', message: 'boom' } } : { error: null }),
    });

    sharer.trackKey('added', 'groq');
    await sharer.flush();
    expect(storage.getItem(SHARE_QUEUE_KEY)).not.toBeNull();

    fail = false;
    await sharer.flush();
    expect(storage.getItem(SHARE_QUEUE_KEY)).toBeNull();

    // Daily cap
    const capStorage = memStorage();
    const capped = createUsageSharer({
      storage: capStorage,
      getUserId: () => 'user-1',
      insertRows: async () => ({ error: null }),
    });
    for (let i = 0; i < DAILY_EVENT_CAP + 15; i++) {
      capped.trackLlm({ providerId: 'openai', model: 'gpt-4o-mini', ok: true, ms: 100 });
    }
    const storedDaily = JSON.parse(capStorage.getItem('jexra.usage.daily.v1'));
    expect(storedDaily.count).toBe(DAILY_EVENT_CAP);
  });
});
