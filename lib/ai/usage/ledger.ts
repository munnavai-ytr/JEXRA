import { useSyncExternalStore } from 'react';
import type { LlmErrorKind } from '../../shortkit/llm/openrouter.ts';
import type { UsageEvent, UsageOp, UsageQueryOpts, UsageRollup, UsageStorageStats } from './types.ts';

export const USAGE_DB_NAME = 'jexra-ai-usage';
export const USAGE_DB_VERSION = 1;
export const EVENTS_STORE = 'events';
export const ROLLUPS_STORE = 'rollups';

export const MAX_RING_EVENTS = 300;
export const MAX_RAW_EVENTS = 1500;
export const MAX_RAW_AGE_MS = 30 * 24 * 60 * 60 * 1000;
export const MAX_ROLLUP_AGE_MS = 180 * 24 * 60 * 60 * 1000;
export const PRUNE_EVERY_WRITES = 200;
export const FLUSH_DEBOUNCE_MS = 500;
export const HOUR_MS = 60 * 60 * 1000;

export const VALID_OPS: ReadonlySet<UsageOp> = new Set(['chat', 'models', 'test']);
const VALID_KINDS: ReadonlySet<LlmErrorKind> = new Set([
  'auth',
  'credits',
  'rate',
  'server',
  'network',
  'timeout',
  'cors',
  'truncated',
  'parse',
  'model',
  'abort',
]);

export function hourBucket(ts: number): number {
  return Math.floor(ts / HOUR_MS) * HOUR_MS;
}

export function rollupKeyString(bucket: number, keyId: string, model: string): string {
  return `${bucket}\0${keyId}\0${model}`;
}

function clampStr(v: unknown, maxLen: number): string {
  if (typeof v !== 'string') return '';
  return v.trim().slice(0, maxLen);
}

function clampPosInt(v: unknown, max: number): number | undefined {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) return undefined;
  return Math.min(max, Math.round(v));
}

function clampCost(v: unknown): number | undefined {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) return undefined;
  return Math.min(10000, Math.round(v * 1e8) / 1e8);
}

/**
 * Strips any unknown fields so prompts, keys, base URLs, or response text
 * can never enter the local usage ledger.
 */
export function sanitizeUsageEvent(input: UsageEvent, fallbackNow = Date.now()): UsageEvent {
  const ts =
    typeof input.ts === 'number' && Number.isFinite(input.ts) && input.ts > 0
      ? Math.round(input.ts)
      : Math.round(fallbackNow);
  const op: UsageOp = VALID_OPS.has(input.op) ? input.op : 'chat';
  const ok = Boolean(input.ok);
  const kind = !ok && input.kind && VALID_KINDS.has(input.kind) ? input.kind : undefined;
  const status =
    typeof input.status === 'number' && Number.isFinite(input.status)
      ? Math.max(100, Math.min(599, Math.round(input.status)))
      : undefined;
  const ms =
    typeof input.ms === 'number' && Number.isFinite(input.ms) && input.ms >= 0
      ? Math.min(600_000, Math.round(input.ms))
      : 0;
  const tokensIn = clampPosInt(input.tokensIn, 10_000_000);
  const tokensOut = clampPosInt(input.tokensOut, 10_000_000);
  const attempt = clampPosInt(input.attempt, 20);
  const finish = input.finish ? clampStr(input.finish, 40) : undefined;
  const costUsd = clampCost(input.costUsd);

  return {
    ts,
    keyId: clampStr(input.keyId, 80) || 'unknown',
    providerId: clampStr(input.providerId, 40) || 'custom',
    model: clampStr(input.model, 120),
    op,
    ok,
    ...(kind ? { kind } : {}),
    ...(status !== undefined ? { status } : {}),
    ms,
    ...(tokensIn !== undefined ? { tokensIn } : {}),
    ...(tokensOut !== undefined ? { tokensOut } : {}),
    ...(attempt !== undefined && attempt > 0 ? { attempt } : {}),
    ...(finish ? { finish } : {}),
    ...(costUsd !== undefined ? { costUsd } : {}),
  };
}

export function applyEventToRollup(existing: UsageRollup | undefined, ev: UsageEvent): UsageRollup {
  const bucket = hourBucket(ev.ts);
  const base: UsageRollup = existing
    ? {
        ...existing,
        errByKind: { ...existing.errByKind },
      }
    : {
        bucket,
        keyId: ev.keyId,
        providerId: ev.providerId,
        model: ev.model,
        requests: 0,
        okCount: 0,
        errCount: 0,
        tokensIn: 0,
        tokensOut: 0,
        costUsd: 0,
        hasCost: false,
        msSum: 0,
        msMax: 0,
        errByKind: {},
      };

  base.requests += 1;
  if (ev.ok) {
    base.okCount += 1;
  } else {
    base.errCount += 1;
    const k = ev.kind ?? 'model';
    base.errByKind[k] = (base.errByKind[k] ?? 0) + 1;
  }
  if (ev.tokensIn) base.tokensIn += ev.tokensIn;
  if (ev.tokensOut) base.tokensOut += ev.tokensOut;
  if (ev.costUsd !== undefined) {
    base.costUsd = Math.round((base.costUsd + ev.costUsd) * 1e8) / 1e8;
    base.hasCost = true;
  }
  base.msSum += ev.ms;
  if (ev.ms > base.msMax) base.msMax = ev.ms;
  return base;
}

export function filterEvents(events: readonly UsageEvent[], opts?: UsageQueryOpts): UsageEvent[] {
  const from = opts?.from;
  const to = opts?.to;
  const keyId = opts?.keyId;
  const providerId = opts?.providerId;
  const model = opts?.model;
  const includeMeta = opts?.includeMeta ?? false;

  const matched = events.filter((ev) => {
    if (!includeMeta && ev.op !== 'chat') return false;
    if (from !== undefined && ev.ts < from) return false;
    if (to !== undefined && ev.ts > to) return false;
    if (keyId && ev.keyId !== keyId) return false;
    if (providerId && ev.providerId !== providerId) return false;
    if (model && ev.model !== model) return false;
    return true;
  });

  if (opts?.limit !== undefined && opts.limit > 0 && matched.length > opts.limit) {
    return matched.slice(matched.length - opts.limit);
  }
  return matched;
}

export const CSV_HEADERS = [
  'time_iso',
  'provider',
  'model',
  'op',
  'ok',
  'kind',
  'status',
  'ms',
  'tokens_in',
  'tokens_out',
  'attempt',
  'finish',
  'est_cost_usd',
] as const;

/**
 * Formula-injection safe CSV cell escaping:
 * prefixes cells starting with =, +, -, @, tab, or CR with a single quote.
 */
export function escapeCsvCell(value: string | number | boolean | undefined | null): string {
  if (value === undefined || value === null) return '';
  let str = String(value);
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Builds CSV text strictly without keyId, key label, secrets, or story text.
 */
export function formatUsageCsv(events: readonly UsageEvent[]): string {
  const lines: string[] = [CSV_HEADERS.join(',')];
  for (const ev of events) {
    const row = [
      new Date(ev.ts).toISOString(),
      ev.providerId,
      ev.model,
      ev.op,
      ev.ok ? 'true' : 'false',
      ev.kind ?? '',
      ev.status ?? '',
      ev.ms,
      ev.tokensIn ?? '',
      ev.tokensOut ?? '',
      ev.attempt ?? '',
      ev.finish ?? '',
      ev.costUsd !== undefined ? ev.costUsd.toFixed(6) : '',
    ];
    lines.push(row.map(escapeCsvCell).join(','));
  }
  return lines.join('\n');
}

export interface UsageStorageAdapter {
  readonly persistent: boolean;
  init(): Promise<void>;
  appendBatch(events: UsageEvent[]): Promise<UsageEvent[]>;
  getAllEvents(): Promise<UsageEvent[]>;
  getAllRollups(): Promise<UsageRollup[]>;
  prune(now: number, maxRawEvents: number, maxRawAgeMs: number, maxRollupAgeMs: number): Promise<void>;
  clear(): Promise<void>;
}

function createMemoryAdapter(): UsageStorageAdapter {
  let nextId = 1;
  let events: UsageEvent[] = [];
  const rollups = new Map<string, UsageRollup>();

  return {
    persistent: false,
    async init() {
      // no-op
    },
    async appendBatch(batch) {
      const inserted: UsageEvent[] = [];
      for (const raw of batch) {
        const ev: UsageEvent = { ...raw, id: nextId++ };
        events.push(ev);
        inserted.push(ev);
        const rk = rollupKeyString(hourBucket(ev.ts), ev.keyId, ev.model);
        rollups.set(rk, applyEventToRollup(rollups.get(rk), ev));
      }
      return inserted;
    },
    async getAllEvents() {
      return events.slice();
    },
    async getAllRollups() {
      return Array.from(rollups.values());
    },
    async prune(now, maxRawEvents, maxRawAgeMs, maxRollupAgeMs) {
      const minRawTs = now - maxRawAgeMs;
      events = events.filter((e) => e.ts >= minRawTs);
      if (events.length > maxRawEvents) {
        events = events.slice(events.length - maxRawEvents);
      }
      const minBucket = hourBucket(now - maxRollupAgeMs);
      for (const [k, r] of rollups.entries()) {
        if (r.bucket < minBucket) rollups.delete(k);
      }
    },
    async clear() {
      events = [];
      rollups.clear();
    },
  };
}

function idbRequestToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

function txComplete(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

function createIdbAdapter(): UsageStorageAdapter {
  let dbPromise: Promise<IDBDatabase> | null = null;

  const openDb = (): Promise<IDBDatabase> => {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      if (typeof indexedDB === 'undefined') {
        reject(new Error('IndexedDB unavailable'));
        return;
      }
      const req = indexedDB.open(USAGE_DB_NAME, USAGE_DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(EVENTS_STORE)) {
          const evStore = db.createObjectStore(EVENTS_STORE, {
            keyPath: 'id',
            autoIncrement: true,
          });
          evStore.createIndex('ts', 'ts', { unique: false });
          evStore.createIndex('keyId_ts', ['keyId', 'ts'], { unique: false });
        }
        if (!db.objectStoreNames.contains(ROLLUPS_STORE)) {
          const roStore = db.createObjectStore(ROLLUPS_STORE, {
            keyPath: ['bucket', 'keyId', 'model'],
          });
          roStore.createIndex('bucket', 'bucket', { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error('Could not open usage DB'));
      req.onblocked = () => reject(new Error('Usage DB blocked'));
    });
    return dbPromise;
  };

  return {
    persistent: true,
    async init() {
      await openDb();
    },
    async appendBatch(batch) {
      if (batch.length === 0) return [];
      const db = await openDb();
      const tx = db.transaction([EVENTS_STORE, ROLLUPS_STORE], 'readwrite');
      const evStore = tx.objectStore(EVENTS_STORE);
      const roStore = tx.objectStore(ROLLUPS_STORE);

      const inserted: UsageEvent[] = [];
      const pendingRollups = new Map<string, { key: [number, string, string]; events: UsageEvent[] }>();

      for (const ev of batch) {
        const idReq = evStore.add(ev);
        idReq.onsuccess = () => {
          inserted.push({ ...ev, id: Number(idReq.result) });
        };
        const bucket = hourBucket(ev.ts);
        const rk = rollupKeyString(bucket, ev.keyId, ev.model);
        const entry = pendingRollups.get(rk);
        if (entry) {
          entry.events.push(ev);
        } else {
          pendingRollups.set(rk, { key: [bucket, ev.keyId, ev.model], events: [ev] });
        }
      }

      // Atomic read-modify-write per rollup key inside the same transaction
      for (const group of pendingRollups.values()) {
        const getReq = roStore.get(group.key);
        getReq.onsuccess = () => {
          let current = getReq.result as UsageRollup | undefined;
          for (const ev of group.events) {
            current = applyEventToRollup(current, ev);
          }
          if (current) roStore.put(current);
        };
      }

      await txComplete(tx);
      return inserted;
    },
    async getAllEvents() {
      const db = await openDb();
      const tx = db.transaction(EVENTS_STORE, 'readonly');
      const all = (await idbRequestToPromise(tx.objectStore(EVENTS_STORE).getAll())) as UsageEvent[];
      return all.sort((a, b) => a.ts - b.ts || (a.id ?? 0) - (b.id ?? 0));
    },
    async getAllRollups() {
      const db = await openDb();
      const tx = db.transaction(ROLLUPS_STORE, 'readonly');
      const all = (await idbRequestToPromise(tx.objectStore(ROLLUPS_STORE).getAll())) as UsageRollup[];
      return all.sort((a, b) => a.bucket - b.bucket);
    },
    async prune(now, maxRawEvents, maxRawAgeMs, maxRollupAgeMs) {
      const db = await openDb();
      const minRawTs = now - maxRawAgeMs;
      const minBucket = hourBucket(now - maxRollupAgeMs);

      const tx = db.transaction([EVENTS_STORE, ROLLUPS_STORE], 'readwrite');
      const evStore = tx.objectStore(EVENTS_STORE);
      const tsIdx = evStore.index('ts');

      // Delete old events by ts range
      await new Promise<void>((resolve) => {
        const range = IDBKeyRange.upperBound(minRawTs, true);
        const curReq = tsIdx.openCursor(range);
        curReq.onsuccess = () => {
          const cur = curReq.result;
          if (!cur) {
            resolve();
            return;
          }
          cur.delete();
          cur.continue();
        };
        curReq.onerror = () => resolve();
      });

      // Trim excess newest-kept events
      const count = await idbRequestToPromise(evStore.count());
      if (count > maxRawEvents) {
        let toDelete = count - maxRawEvents;
        await new Promise<void>((resolve) => {
          const curReq = tsIdx.openCursor();
          curReq.onsuccess = () => {
            const cur = curReq.result;
            if (!cur || toDelete <= 0) {
              resolve();
              return;
            }
            cur.delete();
            toDelete -= 1;
            cur.continue();
          };
          curReq.onerror = () => resolve();
        });
      }

      // Prune old rollups
      const roStore = tx.objectStore(ROLLUPS_STORE);
      const bIdx = roStore.index('bucket');
      await new Promise<void>((resolve) => {
        const range = IDBKeyRange.upperBound(minBucket, true);
        const curReq = bIdx.openCursor(range);
        curReq.onsuccess = () => {
          const cur = curReq.result;
          if (!cur) {
            resolve();
            return;
          }
          cur.delete();
          cur.continue();
        };
        curReq.onerror = () => resolve();
      });

      await txComplete(tx);
    },
    async clear() {
      const db = await openDb();
      const tx = db.transaction([EVENTS_STORE, ROLLUPS_STORE], 'readwrite');
      tx.objectStore(EVENTS_STORE).clear();
      tx.objectStore(ROLLUPS_STORE).clear();
      await txComplete(tx);
    },
  };
}

export interface UsageLedgerDeps {
  adapter?: UsageStorageAdapter;
  now?: () => number;
  debounceMs?: number;
  isHidden?: () => boolean;
  maxRawEvents?: number;
  maxRawAgeMs?: number;
  maxRollupAgeMs?: number;
  pruneEveryWrites?: number;
}

export interface UsageLedger {
  recordUsage(input: UsageEvent): UsageEvent;
  flush(): Promise<void>;
  getRecent(limit?: number): UsageEvent[];
  queryEvents(opts?: UsageQueryOpts): Promise<UsageEvent[]>;
  queryRollups(opts?: { from?: number; to?: number; keyId?: string; providerId?: string }): Promise<UsageRollup[]>;
  clearUsage(): Promise<void>;
  exportCsv(events?: readonly UsageEvent[], opts?: UsageQueryOpts): Promise<string>;
  getStorageStats(): Promise<UsageStorageStats>;
  isPersistent(): boolean;
  subscribeUsage(cb: () => void): () => void;
  getVersion(): number;
  hydrate(): Promise<void>;
  pruneNow(): Promise<void>;
}

export function createUsageLedger(deps?: UsageLedgerDeps): UsageLedger {
  const now = deps?.now ?? (() => Date.now());
  const debounceMs = deps?.debounceMs ?? FLUSH_DEBOUNCE_MS;
  const isHidden =
    deps?.isHidden ??
    (() => typeof document !== 'undefined' && document.visibilityState === 'hidden');
  const maxRawEvents = deps?.maxRawEvents ?? MAX_RAW_EVENTS;
  const maxRawAgeMs = deps?.maxRawAgeMs ?? MAX_RAW_AGE_MS;
  const maxRollupAgeMs = deps?.maxRollupAgeMs ?? MAX_ROLLUP_AGE_MS;
  const pruneEveryWrites = deps?.pruneEveryWrites ?? PRUNE_EVERY_WRITES;

  const memFallback = createMemoryAdapter();
  let adapter: UsageStorageAdapter =
    deps?.adapter ?? (typeof indexedDB !== 'undefined' ? createIdbAdapter() : memFallback);

  let ring: UsageEvent[] = [];
  let queue: UsageEvent[] = [];
  let activeBatchSet: Set<UsageEvent> | null = null;
  let flushTimer: ReturnType<typeof setTimeout> | null = null;
  let flushing: Promise<void> | null = null;
  let writesSincePrune = 0;
  let hydrated = false;
  let hydratePromise: Promise<void> | null = null;

  const listeners = new Set<() => void>();
  let version = 0;
  let pendingNotify = false;
  let notifyTimer: ReturnType<typeof setTimeout> | null = null;
  let lastNotifyAt = 0;

  const emitNow = () => {
    pendingNotify = false;
    lastNotifyAt = now();
    version += 1;
    for (const cb of Array.from(listeners)) {
      try {
        cb();
      } catch {
        // ignore subscriber errors
      }
    }
  };

  const scheduleNotify = () => {
    if (listeners.size === 0) {
      version += 1;
      return;
    }
    if (isHidden()) {
      pendingNotify = true;
      return;
    }
    const elapsed = now() - lastNotifyAt;
    if (elapsed >= 500) {
      emitNow();
      return;
    }
    if (notifyTimer !== null) {
      pendingNotify = true;
      return;
    }
    pendingNotify = true;
    notifyTimer = setTimeout(() => {
      notifyTimer = null;
      if (pendingNotify && !isHidden()) emitNow();
    }, Math.max(50, 500 - elapsed));
  };

  const switchToMemory = async (failedBatch?: UsageEvent[]) => {
    if (adapter === memFallback) return;
    adapter = memFallback;
    // Exclude events currently queued or about to be written by flush() to avoid duplicates
    const pendingSet = new Set<UsageEvent>(queue);
    if (activeBatchSet) {
      for (const item of activeBatchSet) pendingSet.add(item);
    }
    const committed = ring.filter((ev) => !pendingSet.has(ev));
    if (committed.length > 0) {
      try {
        await memFallback.appendBatch(committed);
      } catch {
        // ignore
      }
    }
    if (failedBatch && failedBatch.length > 0) {
      try {
        await memFallback.appendBatch(failedBatch);
      } catch {
        // ignore
      }
    }
  };

  const pruneNow = async (): Promise<void> => {
    try {
      await adapter.prune(now(), maxRawEvents, maxRawAgeMs, maxRollupAgeMs);
    } catch {
      await switchToMemory();
    }
  };

  const hydrate = (): Promise<void> => {
    if (hydrated) return Promise.resolve();
    if (hydratePromise) return hydratePromise;
    hydratePromise = (async () => {
      try {
        await adapter.init();
        await adapter.prune(now(), maxRawEvents, maxRawAgeMs, maxRollupAgeMs);
        const existing = await adapter.getAllEvents();
        const combined = existing.length > 0 ? existing : [];
        // Keep any events recorded before hydration finished
        if (ring.length > 0 && combined.length > 0) {
          const maxTs = combined[combined.length - 1].ts;
          const newer = ring.filter((r) => r.ts > maxTs);
          ring = [...combined, ...newer].slice(-MAX_RING_EVENTS);
        } else if (combined.length > 0) {
          ring = combined.slice(-MAX_RING_EVENTS);
        }
      } catch {
        await switchToMemory();
      } finally {
        hydrated = true;
        scheduleNotify();
      }
    })();
    return hydratePromise;
  };

  const flush = async (): Promise<void> => {
    if (flushTimer !== null) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    if (flushing) {
      await flushing;
      if (queue.length === 0) return;
    }
    if (queue.length === 0) return;

    const batch = queue;
    queue = [];
    activeBatchSet = new Set(batch);

    flushing = (async () => {
      try {
        await hydrate();
        await adapter.appendBatch(batch);
        writesSincePrune += batch.length;
        if (writesSincePrune >= pruneEveryWrites) {
          writesSincePrune = 0;
          await adapter.prune(now(), maxRawEvents, maxRawAgeMs, maxRollupAgeMs);
        }
      } catch {
        await switchToMemory(batch);
      } finally {
        activeBatchSet = null;
        flushing = null;
      }
    })();

    await flushing;
  };

  const scheduleFlush = () => {
    if (flushTimer !== null) return;
    flushTimer = setTimeout(() => {
      flushTimer = null;
      void flush();
    }, debounceMs);
  };

  // Register lifecycle listeners once in browser environments
  if (typeof window !== 'undefined' && typeof document !== 'undefined' && !deps?.adapter) {
    const onHide = () => {
      if (queue.length > 0) void flush();
    };
    const onVis = () => {
      if (document.visibilityState === 'hidden') {
        onHide();
      } else if (pendingNotify) {
        emitNow();
      }
    };
    window.addEventListener('pagehide', onHide);
    document.addEventListener('visibilitychange', onVis);
  }

  return {
    recordUsage(input) {
      const clean = sanitizeUsageEvent(input, now());
      ring.push(clean);
      if (ring.length > MAX_RING_EVENTS) {
        ring = ring.slice(ring.length - MAX_RING_EVENTS);
      }
      queue.push(clean);
      scheduleFlush();
      scheduleNotify();
      return clean;
    },
    flush,
    getRecent(limit = 50) {
      const n = Math.max(0, Math.min(MAX_RING_EVENTS, limit));
      if (n === 0) return [];
      return ring.slice(-n).reverse();
    },
    async queryEvents(opts) {
      await hydrate();
      if (queue.length > 0) await flush();
      let all: UsageEvent[];
      try {
        all = await adapter.getAllEvents();
      } catch {
        all = ring.slice();
      }
      return filterEvents(all, opts);
    },
    async queryRollups(opts) {
      await hydrate();
      if (queue.length > 0) await flush();
      let all: UsageRollup[];
      try {
        all = await adapter.getAllRollups();
      } catch {
        all = [];
      }
      return all.filter((r) => {
        if (opts?.from !== undefined && r.bucket < hourBucket(opts.from)) return false;
        if (opts?.to !== undefined && r.bucket > hourBucket(opts.to)) return false;
        if (opts?.keyId && r.keyId !== opts.keyId) return false;
        if (opts?.providerId && r.providerId !== opts.providerId) return false;
        return true;
      });
    },
    async clearUsage() {
      if (flushTimer !== null) {
        clearTimeout(flushTimer);
        flushTimer = null;
      }
      queue = [];
      ring = [];
      writesSincePrune = 0;
      await hydrate();
      try {
        await adapter.clear();
      } catch {
        await switchToMemory();
        await adapter.clear();
      }
      emitNow();
    },
    async exportCsv(events, opts) {
      const rows = events ?? (await this.queryEvents(opts));
      return formatUsageCsv(rows);
    },
    async getStorageStats() {
      await hydrate();
      if (queue.length > 0) await flush();
      try {
        const [events, rollups] = await Promise.all([
          adapter.getAllEvents(),
          adapter.getAllRollups(),
        ]);
        const approxBytes = events.length * 160 + rollups.length * 220;
        return {
          persistent: adapter.persistent,
          eventCount: events.length,
          rollupCount: rollups.length,
          approxBytes,
        };
      } catch {
        return {
          persistent: false,
          eventCount: ring.length,
          rollupCount: 0,
          approxBytes: ring.length * 160,
        };
      }
    },
    isPersistent() {
      return adapter.persistent;
    },
    subscribeUsage(cb) {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },
    getVersion() {
      return version;
    },
    hydrate,
    pruneNow,
  };
}

let defaultLedger: UsageLedger | null = null;

function getDefaultLedger(): UsageLedger {
  if (!defaultLedger) {
    defaultLedger = createUsageLedger();
  }
  return defaultLedger;
}

export const recordUsage = (ev: UsageEvent) => getDefaultLedger().recordUsage(ev);
export const flushUsage = () => getDefaultLedger().flush();
export const getRecentUsage = (limit?: number) => getDefaultLedger().getRecent(limit);
export const queryUsageEvents = (opts?: UsageQueryOpts) => getDefaultLedger().queryEvents(opts);
export const queryUsageRollups = (opts?: {
  from?: number;
  to?: number;
  keyId?: string;
  providerId?: string;
}) => getDefaultLedger().queryRollups(opts);
export const clearUsage = () => getDefaultLedger().clearUsage();
export const exportUsageCsv = (events?: readonly UsageEvent[], opts?: UsageQueryOpts) =>
  getDefaultLedger().exportCsv(events, opts);
export const getUsageStorageStats = () => getDefaultLedger().getStorageStats();
export const isUsagePersistent = () => getDefaultLedger().isPersistent();
export const subscribeUsage = (cb: () => void) => getDefaultLedger().subscribeUsage(cb);
export const hydrateUsage = () => getDefaultLedger().hydrate();

/**
 * Throttled React subscription hook (max ~2 renders/s, paused while tab hidden).
 */
export function useUsageVersion(): number {
  const ledger = getDefaultLedger();
  return useSyncExternalStore(
    ledger.subscribeUsage,
    ledger.getVersion,
    () => 0
  );
}
