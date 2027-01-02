/**
 * Small bounded LRU cache for built scene graphs (default max 3 alive).
 */
export class SceneGraphCache<T> {
  private readonly maxEntries: number;
  private readonly map = new Map<string, T>();
  private readonly onEvict?: (value: T, key: string) => void;

  constructor(maxEntries = 3, onEvict?: (value: T, key: string) => void) {
    this.maxEntries = Math.max(1, Math.trunc(maxEntries));
    this.onEvict = onEvict;
  }

  get size(): number {
    return this.map.size;
  }

  keys(): string[] {
    return Array.from(this.map.keys());
  }

  get(key: string): T | undefined {
    const val = this.map.get(key);
    if (val === undefined) return undefined;
    // Refresh recency
    this.map.delete(key);
    this.map.set(key, val);
    return val;
  }

  set(key: string, value: T): void {
    if (this.map.has(key)) {
      const prev = this.map.get(key) as T;
      this.map.delete(key);
      if (prev !== value && this.onEvict) {
        this.onEvict(prev, key);
      }
    }
    this.map.set(key, value);
    while (this.map.size > this.maxEntries) {
      const oldest = this.map.keys().next().value;
      if (oldest === undefined) break;
      const evicted = this.map.get(oldest) as T;
      this.map.delete(oldest);
      this.onEvict?.(evicted, oldest);
    }
  }

  clear(): void {
    if (this.onEvict) {
      for (const [key, val] of this.map.entries()) {
        this.onEvict(val, key);
      }
    }
    this.map.clear();
  }
}

/**
 * Cheap deterministic shallow prop comparison (avoids JSON.stringify per frame).
 */
export function propsShallowEqual(
  a: Record<string, unknown> | undefined,
  b: Record<string, unknown> | undefined
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (let i = 0; i < keysA.length; i += 1) {
    const k = keysA[i];
    const va = a[k];
    const vb = b[k];
    if (va === vb) continue;
    if (Array.isArray(va) && Array.isArray(vb)) {
      if (va.length !== vb.length) return false;
      for (let j = 0; j < va.length; j += 1) {
        if (va[j] !== vb[j]) return false;
      }
      continue;
    }
    if (
      va &&
      vb &&
      typeof va === 'object' &&
      typeof vb === 'object' &&
      !Array.isArray(va) &&
      !Array.isArray(vb)
    ) {
      if (!propsShallowEqual(va as Record<string, unknown>, vb as Record<string, unknown>)) {
        return false;
      }
      continue;
    }
    return false;
  }
  return true;
}
