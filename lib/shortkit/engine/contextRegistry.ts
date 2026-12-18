export interface ActiveWebGLContext {
  id: string;
  label: string;
  createdAt: number;
}

const activeContexts = new Map<string, ActiveWebGLContext>();
let nextCtxSeq = 1;

/**
 * Registers a newly created WebGL context and enforces the single-live-context invariant.
 * Throws a clear error if another context is still alive to prevent dual-GPU OOM crashes on phones.
 */
export function registerWebGLContext(label: string): string {
  if (activeContexts.size >= 1) {
    const existing = Array.from(activeContexts.values())[0];
    throw new Error(
      `[contextRegistry] Cannot open WebGL context "${label}" while "${existing.label}" (${existing.id}) is still alive. Dispose the existing scene first.`
    );
  }
  const id = `webgl-${nextCtxSeq++}`;
  activeContexts.set(id, { id, label, createdAt: Date.now() });
  return id;
}

export function unregisterWebGLContext(id: string | null | undefined): void {
  if (!id) return;
  activeContexts.delete(id);
}

export function getActiveWebGLContexts(): ActiveWebGLContext[] {
  return Array.from(activeContexts.values());
}

export function clearWebGLContextsForTest(): void {
  activeContexts.clear();
}
